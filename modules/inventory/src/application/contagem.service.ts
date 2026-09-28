import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, asc, desc, eq } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { cabeNaUnidade, comparar, subtrair } from "../domain/quantidade.js";
import { balances, countItems, counts, moves } from "../schema/inventory.js";
import { conflitoDeSaldo } from "./erros.js";
import { CATALOGO_DE_PRODUTOS, type CatalogoDeProdutos } from "./ports.js";
import type { Ator } from "./movimentos.service.js";

export interface ContagemResumo {
  readonly id: string;
  readonly warehouseId: string;
  readonly status: string;
  readonly notes: string | null;
  readonly startedAt: Date;
  readonly closedAt: Date | null;
}

export interface LinhaDaContagem {
  readonly id: string;
  readonly productId: string;
  /** Vem do Cadastros pela porta: a folha mostra nome, e nao identificador. */
  readonly sku: string;
  readonly productName: string;
  readonly expectedQuantity: string;
  readonly countedQuantity: string;
  /** `contado - esperado`. Positivo sobrou; negativo faltou. */
  readonly difference: string;
  readonly notes: string | null;
}

export interface ContagemDetalhe extends ContagemResumo {
  readonly itens: readonly LinhaDaContagem[];
  readonly divergentes: number;
}

export interface ResultadoDoFechamento {
  readonly id: string;
  readonly itens: number;
  readonly divergentes: number;
  readonly ajustes: number;
}

/**
 * Inventario: contar, comparar, e ajustar pelo LIVRO.
 *
 * Fechar a contagem nao escreve saldo. Ela gera um movimento de ajuste por
 * divergencia, com a contagem como documento de origem - e o saldo continua
 * sendo a soma dos movimentos, como em todo o resto do modulo. O criterio de
 * saida da fase nao abre excecao para o inventario, e essa e a razao de o
 * fechamento ser feito assim e nao com um `UPDATE` no saldo.
 */
@Injectable()
export class ContagemService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_DE_PRODUTOS) private readonly catalogo: CatalogoDeProdutos,
  ) {}

  /** Abre a contagem de um deposito. Uma por deposito, no maximo. */
  async abrir(ator: Ator, warehouseId: string, notes?: string | null): Promise<ContagemResumo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });

        const [aberta] = await tx
          .select({ id: counts.id })
          .from(counts)
          .where(
            and(
              eq(counts.companyId, ator.companyId),
              eq(counts.warehouseId, warehouseId),
              eq(counts.status, "open"),
            ),
          )
          .limit(1);
        if (aberta) {
          // Duas contagens simultaneas do mesmo deposito produzem ajustes que
          // se cancelam, e ninguem entende o resultado.
          throw new BadRequestException("Já existe uma contagem aberta neste depósito.");
        }

        const id = uuidv7();
        await escopo.insertInto(counts, {
          id,
          warehouseId,
          status: "open",
          notes: notes ?? null,
          startedAt: new Date(),
          createdBy: ator.userId,
        });

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "inventory.count.open",
          entityType: "inventory_count",
          entityId: id,
          after: { warehouseId },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        const [criada] = await escopo.selectFrom(counts, eq(counts.id, id)).limit(1);
        return this.resumo(criada as typeof counts.$inferSelect);
      },
      ator.userId,
    );
  }

  /**
   * Anota o que foi contado de um produto.
   *
   * O esperado e capturado AQUI, no instante da anotacao - e nao no fechamento.
   * Recalcular no fechamento faria a divergencia mudar sozinha entre uma coisa
   * e outra, e quem contou seria contestado por um numero que nunca viu.
   */
  async anotar(
    ator: Ator,
    countId: string,
    productId: string,
    contado: string,
    notes?: string | null,
  ): Promise<LinhaDaContagem> {
    // A mesma regra do lancamento: peca vendida em "UN" nao tem meia peca.
    // Sem esta conferencia, a fracao entrava pela contagem e o FECHAMENTO
    // gerava um ajuste fracionado - passando por baixo da regra que o
    // lancamento faz valer.
    const produto = await this.catalogo.produto(ator.companyId, productId);
    if (!produto) throw new NotFoundException("Produto não encontrado nesta empresa.");
    if (!cabeNaUnidade(contado, produto.casasDaUnidade)) {
      throw new BadRequestException(
        produto.casasDaUnidade === 0
          ? "A unidade deste produto não aceita fração."
          : `A unidade deste produto aceita no máximo ${produto.casasDaUnidade} casa(s) decimal(is).`,
      );
    }

    // O nome para exibir, ANTES da transacao (CLAUDE.md, defeito 2).
    //
    // Era pedido de dentro dela, depois de a linha ja ter sido gravada: a
    // transacao segurava a conexao e as travas das linhas escritas enquanto a
    // porta pedia uma SEGUNDA conexao ao pool. Dez pessoas anotando contagem
    // ao mesmo tempo num inventario de galpao seguravam as dez conexoes e
    // pediam a decima primeira - e a API inteira parava por dez segundos, ate o
    // tempo de espera derrubar todas, sem erro que dissesse por que.
    //
    // A linha acima (`catalogo.produto`) ja fazia a coisa certa; esta tinha
    // escapado.
    const exibicao = (await this.catalogo.paraExibir(ator.companyId, [productId])).get(productId);

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const contagem = await this.exigirAberta(tx, ator, countId);

        const [saldo] = await tx
          .select({ quantity: balances.quantity })
          .from(balances)
          .where(
            and(
              eq(balances.companyId, ator.companyId),
              eq(balances.warehouseId, contagem.warehouseId),
              eq(balances.productId, productId),
            ),
          )
          .limit(1);
        const esperado = saldo?.quantity ?? "0";

        const [existente] = await tx
          .select({ id: countItems.id })
          .from(countItems)
          .where(and(eq(countItems.countId, countId), eq(countItems.productId, productId)))
          .limit(1);

        const id = existente?.id ?? uuidv7();
        if (existente) {
          // Recontar o mesmo produto SUBSTITUI a anotacao anterior: duas linhas
          // divergentes do mesmo item gerariam dois ajustes, e o segundo
          // desfaria parte do primeiro.
          await escopo.update(
            countItems,
            { countedQuantity: contado, expectedQuantity: esperado, notes: notes ?? null },
            eq(countItems.id, id),
          );
        } else {
          await escopo.insertInto(countItems, {
            id,
            countId,
            productId,
            expectedQuantity: esperado,
            countedQuantity: contado,
            notes: notes ?? null,
            createdBy: ator.userId,
          });
        }

        return {
          id,
          productId,
          sku: exibicao?.sku ?? "",
          productName: exibicao?.name ?? "",
          expectedQuantity: esperado,
          countedQuantity: contado,
          difference: subtrair(contado, esperado),
          notes: notes ?? null,
        };
      },
      ator.userId,
    );
  }

  /** A contagem com as linhas, e quantas divergem. */
  async detalhe(ator: Ator, countId: string): Promise<ContagemDetalhe> {
    const { contagem, linhas } = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [achada] = await tx
          .select()
          .from(counts)
          .where(and(eq(counts.companyId, ator.companyId), eq(counts.id, countId)))
          .limit(1);
        if (!achada) throw new NotFoundException("Contagem não encontrada nesta empresa.");

        const doBanco = await tx
          .select()
          .from(countItems)
          .where(and(eq(countItems.companyId, ator.companyId), eq(countItems.countId, countId)))
          .orderBy(asc(countItems.createdAt));
        return { contagem: achada, linhas: doBanco };
      },
      ator.userId,
    );

    // Os nomes DEPOIS da transacao, e nao dentro dela: a porta abre a propria,
    // e pedi-la com esta aberta prendia duas conexoes do pool por requisicao.
    const produtos = await this.catalogo.paraExibir(
      ator.companyId,
      linhas.map((l) => l.productId),
    );

    const itens = linhas.map((l) => {
      const produto = produtos.get(l.productId);
      return {
        id: l.id,
        productId: l.productId,
        sku: produto?.sku ?? "",
        // Produto removido do cadastro nao vira identificador cru na folha:
        // ele foi contado, e a linha precisa continuar legivel.
        productName: produto?.name ?? "(produto removido do cadastro)",
        expectedQuantity: l.expectedQuantity,
        countedQuantity: l.countedQuantity,
        difference: subtrair(l.countedQuantity, l.expectedQuantity),
        notes: l.notes,
      };
    });

    return {
      ...this.resumo(contagem),
      itens,
      divergentes: itens.filter((i) => comparar(i.difference, "0") !== 0).length,
    };
  }

  /** As contagens do deposito, da mais recente para a mais antiga. */
  async listar(ator: Ator, warehouseId?: string): Promise<readonly ContagemResumo[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const filtro = warehouseId
          ? and(eq(counts.companyId, ator.companyId), eq(counts.warehouseId, warehouseId))!
          : eq(counts.companyId, ator.companyId);
        const linhas = await tx
          .select()
          .from(counts)
          .where(filtro)
          .orderBy(desc(counts.startedAt))
          .limit(100);
        return linhas.map((l) => this.resumo(l));
      },
      ator.userId,
    );
  }

  /**
   * Fecha a contagem, gerando UM AJUSTE POR DIVERGENCIA.
   *
   * Nao escreve saldo: gera movimento, e o saldo e consequencia - como em todo
   * o resto do modulo. Cada ajuste aponta para a contagem como documento de
   * origem, entao o historico do produto responde "de onde veio este ajuste"
   * sem que ninguem precise adivinhar.
   */
  async fechar(ator: Ator, countId: string): Promise<ResultadoDoFechamento> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const contagem = await this.exigirAberta(tx, ator, countId, true);

        const linhas = await tx
          .select()
          .from(countItems)
          .where(and(eq(countItems.companyId, ator.companyId), eq(countItems.countId, countId)));

        let ajustes = 0;
        let divergentes = 0;
        for (const linha of linhas) {
          const diferenca = subtrair(linha.countedQuantity, linha.expectedQuantity);
          if (comparar(diferenca, "0") === 0) continue;
          divergentes += 1;

          const sobrou = comparar(diferenca, "0") > 0;
          await escopo.insertInto(moves, {
            id: uuidv7(),
            warehouseId: contagem.warehouseId,
            productId: linha.productId,
            kind: sobrou ? "adjust_in" : "adjust_out",
            // A quantidade e sempre positiva: o sentido esta no tipo.
            quantity: sobrou ? diferenca : diferenca.replace("-", ""),
            unitCost: null,
            origin: "count",
            referenceId: countId,
            notes: `Inventário: esperado ${linha.expectedQuantity}, contado ${linha.countedQuantity}`,
            occurredAt: new Date(),
            createdAt: new Date(),
            createdBy: ator.userId,
          });
          ajustes += 1;
        }

        await escopo.update(
          counts,
          { status: "closed", closedAt: new Date(), closedBy: ator.userId },
          eq(counts.id, countId),
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "inventory.count.close",
          entityType: "inventory_count",
          entityId: countId,
          after: { itens: linhas.length, divergentes, ajustes },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return { id: countId, itens: linhas.length, divergentes, ajustes };
      },
      ator.userId,
    ).catch(conflitoDeSaldo);
  }

  /**
   * Cancela: a contagem fica no historico, e NAO gera ajuste nenhum.
   *
   * Apagar seria perder o registro de que alguem contou o deposito naquele dia -
   * e de que a contagem foi descartada, que e justamente o que se quer saber
   * quando o numero nao bate no mes seguinte.
   */
  async cancelar(ator: Ator, countId: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await this.exigirAberta(tx, ator, countId);
        await escopo.update(
          counts,
          { status: "cancelled", closedAt: new Date(), closedBy: ator.userId },
          eq(counts.id, countId),
        );
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "inventory.count.cancel",
          entityType: "inventory_count",
          entityId: countId,
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );
  }

  private async exigirAberta(
    tx: Executor,
    ator: Ator,
    countId: string,
    travar = false,
  ): Promise<typeof counts.$inferSelect> {
    // `FOR UPDATE` no fechamento: dois fechamentos simultaneos passariam os
    // dois pela conferencia de status e emitiriam o conjunto INTEIRO de
    // ajustes duas vezes - dobrando cada divergencia, com dois documentos que
    // parecem corretos. Com a linha travada, o segundo espera, ve `closed` e
    // recusa.
    const consulta = tx
      .select()
      .from(counts)
      .where(and(eq(counts.companyId, ator.companyId), eq(counts.id, countId)))
      .limit(1);
    const [contagem] = await (travar ? consulta.for("update") : consulta);
    if (!contagem) throw new NotFoundException("Contagem não encontrada nesta empresa.");
    if (contagem.status !== "open") {
      // Fechada, ela ja virou ajuste no livro. Reabrir seria gerar o ajuste
      // duas vezes, e o segundo desfaria o primeiro pela metade.
      throw new BadRequestException("Esta contagem já foi fechada ou cancelada.");
    }
    return contagem;
  }

  private resumo(linha: typeof counts.$inferSelect): ContagemResumo {
    return {
      id: linha.id,
      warehouseId: linha.warehouseId,
      status: linha.status,
      notes: linha.notes,
      startedAt: linha.startedAt,
      closedAt: linha.closedAt,
    };
  }
}
