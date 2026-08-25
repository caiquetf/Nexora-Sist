import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, desc, eq, isNull } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import {
  ehEntrada,
  tipoDoEstorno,
  type OrigemDeMovimento,
  type TipoDeMovimento,
} from "../domain/movimento.js";
import { cabeNaUnidade } from "../domain/quantidade.js";
import { balances, moves, warehouses } from "../schema/inventory.js";
import { conflitoDeSaldo, violouUnicidade } from "./erros.js";
import { CATALOGO_DE_PRODUTOS, type CatalogoDeProdutos } from "./ports.js";

/** Quem age. O escopo vem do token, nunca do corpo da requisicao. */
export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string;
  readonly userAgent?: string;
}

export interface MovimentoRegistrado {
  readonly id: string;
  readonly kind: TipoDeMovimento;
  readonly quantity: string;
  readonly saldoDepois: string;
}

export interface EntradaDeMovimento {
  readonly warehouseId: string;
  readonly productId: string;
  readonly kind: TipoDeMovimento;
  readonly quantity: string;
  readonly unitCost?: string | null;
  readonly origin?: OrigemDeMovimento;
  readonly referenceId?: string | null;
  readonly notes?: string | null;
  readonly occurredAt?: Date;
}

/** Uma linha do lancamento em lote: o movimento, sem o deposito repetido. */
export interface LinhaDoLote {
  readonly warehouseId: string;
  readonly productId: string;
  readonly kind: TipoDeMovimento;
  readonly quantity: string;
  readonly unitCost?: string | null;
  readonly notes?: string | null;
}

export interface EntradaDeTransferencia {
  readonly origemId: string;
  readonly destinoId: string;
  readonly productId: string;
  readonly quantity: string;
  readonly notes?: string | null;
  readonly occurredAt?: Date;
}

export interface TransferenciaRegistrada {
  readonly transferId: string;
  readonly saida: MovimentoRegistrado;
  readonly entrada: MovimentoRegistrado;
}

export interface LinhaDoHistorico {
  readonly id: string;
  readonly kind: TipoDeMovimento;
  readonly quantity: string;
  readonly unitCost: string | null;
  readonly origin: string;
  readonly notes: string | null;
  readonly reversesId: string | null;
  readonly transferId: string | null;
  readonly occurredAt: Date;
  readonly warehouseId: string;
  readonly warehouseName: string;
}

/**
 * Lancamento no livro de estoque.
 *
 * O servico NAO calcula saldo. Ele grava o movimento e le o saldo de volta; o
 * calculo e do gatilho do banco (migration 0001). Essa separacao e o que faz o
 * criterio de saida da fase ser verdade sob concorrencia: dois lancamentos
 * simultaneos serializam no bloqueio da linha de saldo, e nenhum caminho da
 * aplicacao consegue gravar um saldo que discorde do livro.
 */
@Injectable()
export class MovimentosService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_DE_PRODUTOS) private readonly catalogo: CatalogoDeProdutos,
  ) {}

  /** Lanca um movimento e devolve o saldo resultante. */
  async registrar(ator: Ator, entrada: EntradaDeMovimento): Promise<MovimentoRegistrado> {
    const produto = await this.catalogo.produto(ator.companyId, entrada.productId);
    if (!produto) {
      throw new NotFoundException("Produto não encontrado nesta empresa.");
    }
    // A unidade decide o que e uma quantidade legitima. Sem esta conferencia,
    // 0,5 peca entra por uma importacao e a contagem nunca mais fecha.
    if (!cabeNaUnidade(entrada.quantity, produto.casasDaUnidade)) {
      throw new BadRequestException(
        produto.casasDaUnidade === 0
          ? "A unidade deste produto não aceita fração."
          : `A unidade deste produto aceita no máximo ${produto.casasDaUnidade} casa(s) decimal(is).`,
      );
    }
    if (!ehEntrada(entrada.kind) && entrada.unitCost) {
      // Custo em saida seria um numero que ninguem usa: o que sai vale o custo
      // medio. Aceita-lo em silencio faria alguem acreditar que ele foi
      // considerado em algum lugar.
      throw new BadRequestException("Saída não leva custo unitário: ela consome o custo médio.");
    }

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await this.exigirDeposito(escopo, entrada.warehouseId);

        const id = uuidv7();
        await escopo.insertInto(moves, {
          id,
          warehouseId: entrada.warehouseId,
          productId: entrada.productId,
          kind: entrada.kind,
          quantity: entrada.quantity,
          unitCost: entrada.unitCost ?? null,
          origin: entrada.origin ?? "manual",
          referenceId: entrada.referenceId ?? null,
          notes: entrada.notes ?? null,
          occurredAt: entrada.occurredAt ?? new Date(),
          createdAt: new Date(),
          createdBy: ator.userId,
        });

        const saldo = await this.saldoDe(
          tx,
          ator.companyId,
          entrada.warehouseId,
          entrada.productId,
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: `inventory.move.${entrada.kind}`,
          entityType: "inventory_move",
          entityId: id,
          after: {
            productId: entrada.productId,
            warehouseId: entrada.warehouseId,
            quantity: entrada.quantity,
            saldoDepois: saldo,
          },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
          ...(ator.userAgent ? { userAgent: ator.userAgent } : {}),
        });

        return { id, kind: entrada.kind, quantity: entrada.quantity, saldoDepois: saldo };
      },
      ator.userId,
    ).catch(conflitoDeSaldo);
  }

  /**
   * Lanca VARIOS movimentos numa transacao so.
   *
   * A alternativa - um `registrar` por linha - parece igual e nao e: se a
   * terceira linha for recusada por saldo, as duas primeiras ja estao gravadas
   * e commitadas, e a mercadoria delas sumiu do sistema no meio de uma entrega.
   * Foi exatamente esse o defeito que a baixa de venda tinha.
   *
   * Ou tudo entra no livro, ou nada entra. O saldo de cada linha e lido depois
   * da gravacao dela, como em `registrar`: quem calcula continua sendo o
   * gatilho do banco, e duas linhas do MESMO produto no mesmo lote acumulam
   * corretamente porque a segunda le o saldo que a primeira ja produziu.
   */
  async registrarLote(
    ator: Ator,
    linhas: readonly LinhaDoLote[],
    comum: { origin?: OrigemDeMovimento; referenceId?: string | null; occurredAt?: Date } = {},
  ): Promise<readonly MovimentoRegistrado[]> {
    if (linhas.length === 0) return [];

    // As conferencias acontecem ANTES de abrir a transacao, e numa consulta so:
    // a porta abre a propria transacao, e chama-la de dentro desta pegaria uma
    // segunda conexao do pool enquanto esta segura a primeira - dez requisicoes
    // simultaneas travariam a API para sempre.
    const produtos = await this.catalogo.produtos(
      ator.companyId,
      linhas.map((l) => l.productId),
    );
    for (const linha of linhas) {
      const produto = produtos.get(linha.productId);
      if (!produto) throw new NotFoundException("Produto não encontrado nesta empresa.");
      if (!cabeNaUnidade(linha.quantity, produto.casasDaUnidade)) {
        throw new BadRequestException(
          produto.casasDaUnidade === 0
            ? "A unidade deste produto não aceita fração."
            : `A unidade deste produto aceita no máximo ${produto.casasDaUnidade} casa(s) decimal(is).`,
        );
      }
      if (!ehEntrada(linha.kind) && linha.unitCost) {
        throw new BadRequestException("Saída não leva custo unitário: ela consome o custo médio.");
      }
    }

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const depositos = new Set(linhas.map((l) => l.warehouseId));
        for (const warehouseId of depositos) await this.exigirDeposito(escopo, warehouseId);

        const registrados: MovimentoRegistrado[] = [];
        for (const linha of linhas) {
          const id = uuidv7();
          await escopo.insertInto(moves, {
            id,
            warehouseId: linha.warehouseId,
            productId: linha.productId,
            kind: linha.kind,
            quantity: linha.quantity,
            unitCost: linha.unitCost ?? null,
            origin: comum.origin ?? "manual",
            referenceId: comum.referenceId ?? null,
            notes: linha.notes ?? null,
            occurredAt: comum.occurredAt ?? new Date(),
            createdAt: new Date(),
            createdBy: ator.userId,
          });

          const saldo = await this.saldoDe(tx, ator.companyId, linha.warehouseId, linha.productId);
          registrados.push({ id, kind: linha.kind, quantity: linha.quantity, saldoDepois: saldo });
        }

        // UM registro de auditoria para o lote, e nao um por linha: o lote e um
        // ato so - "a venda tal baixou o estoque" -, e N linhas na trilha
        // esconderiam o ato dentro do detalhe.
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "inventory.move.batch",
          entityType: "inventory_move",
          entityId: comum.referenceId ?? registrados[0]!.id,
          after: {
            origin: comum.origin ?? "manual",
            linhas: registrados.map((m, i) => ({
              id: m.id,
              productId: linhas[i]!.productId,
              warehouseId: linhas[i]!.warehouseId,
              kind: m.kind,
              quantity: m.quantity,
              saldoDepois: m.saldoDepois,
            })),
          },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
          ...(ator.userAgent ? { userAgent: ator.userAgent } : {}),
        });

        return registrados;
      },
      ator.userId,
    ).catch(conflitoDeSaldo);
  }

  /**
   * Transfere entre depositos: DUAS pernas, numa transacao so.
   *
   * Uma linha so - "mudou de deposito" - deixaria o historico de cada deposito
   * incompleto, e o saldo de cada um deixaria de ser a soma dos movimentos DELE.
   * Duas pernas na MESMA transacao e o que impede o pior desfecho: sair de um
   * lado e nao entrar no outro, com a mercadoria desaparecendo do sistema
   * enquanto esta num caminhao.
   */
  async transferir(ator: Ator, entrada: EntradaDeTransferencia): Promise<TransferenciaRegistrada> {
    if (entrada.origemId === entrada.destinoId) {
      throw new BadRequestException("A origem e o destino da transferência são o mesmo depósito.");
    }

    const produto = await this.catalogo.produto(ator.companyId, entrada.productId);
    if (!produto) throw new NotFoundException("Produto não encontrado nesta empresa.");
    if (!cabeNaUnidade(entrada.quantity, produto.casasDaUnidade)) {
      throw new BadRequestException(
        produto.casasDaUnidade === 0
          ? "A unidade deste produto não aceita fração."
          : `A unidade deste produto aceita no máximo ${produto.casasDaUnidade} casa(s) decimal(is).`,
      );
    }

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await this.exigirDeposito(escopo, entrada.origemId);
        await this.exigirDeposito(escopo, entrada.destinoId);

        const transferId = uuidv7();
        const quando = entrada.occurredAt ?? new Date();

        // O custo VIAJA com a mercadoria.
        //
        // A perna de entrada leva o custo medio da ORIGEM. Sem isso, transferir
        // para um deposito que ainda nao tem o produto criava a linha de saldo
        // com custo zero - e o custo da mercadoria era destruido pela
        // transferencia, nao movido. O estoque continuava certo em quantidade e
        // errado em dinheiro, que e a divergencia mais dificil de encontrar.
        //
        // Lido ANTES das duas pernas: a saida nao altera a media da origem, mas
        // ler depois seria depender disso continuar verdade.
        const custoDaOrigem = await this.custoMedioDe(
          tx,
          ator.companyId,
          entrada.origemId,
          entrada.productId,
        );

        const comum = {
          productId: entrada.productId,
          quantity: entrada.quantity,
          origin: "transfer" as const,
          transferId,
          notes: entrada.notes ?? null,
          occurredAt: quando,
          createdAt: new Date(),
          createdBy: ator.userId,
        };

        // A SAIDA primeiro: se o saldo da origem nao permitir, a transacao
        // inteira cai antes de a entrada existir. Na ordem inversa, a entrada
        // ficaria gravada por um instante - e num banco que caisse no meio,
        // gravada de vez, criando mercadoria do nada.
        const saidaId = uuidv7();
        await escopo.insertInto(moves, {
          ...comum,
          id: saidaId,
          warehouseId: entrada.origemId,
          kind: "transfer_out",
        });

        const entradaId = uuidv7();
        await escopo.insertInto(moves, {
          ...comum,
          id: entradaId,
          warehouseId: entrada.destinoId,
          kind: "transfer_in",
          // Custo zero nao entra: um custo em branco e melhor do que um custo
          // falso, porque a media so ignora o primeiro.
          unitCost: custoDaOrigem === "0" ? null : custoDaOrigem,
        });

        const saldoOrigem = await this.saldoDe(
          tx,
          ator.companyId,
          entrada.origemId,
          entrada.productId,
        );
        const saldoDestino = await this.saldoDe(
          tx,
          ator.companyId,
          entrada.destinoId,
          entrada.productId,
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "inventory.transfer",
          entityType: "inventory_transfer",
          entityId: transferId,
          after: {
            productId: entrada.productId,
            origem: entrada.origemId,
            destino: entrada.destinoId,
            quantidade: entrada.quantity,
          },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return {
          transferId,
          saida: {
            id: saidaId,
            kind: "transfer_out" as const,
            quantity: entrada.quantity,
            saldoDepois: saldoOrigem,
          },
          entrada: {
            id: entradaId,
            kind: "transfer_in" as const,
            quantity: entrada.quantity,
            saldoDepois: saldoDestino,
          },
        };
      },
      ator.userId,
    ).catch(conflitoDeSaldo);
  }

  /**
   * Estorna um movimento com OUTRO movimento.
   *
   * Nunca apagando nem editando o original - o banco recusaria os dois, e e de
   * proposito. O estorno aponta para quem ele desfaz, e os dois aparecem no
   * historico: a pergunta "por que este saldo mudou duas vezes" tem resposta.
   */
  async estornar(ator: Ator, movimentoId: string, motivo?: string): Promise<MovimentoRegistrado> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [original] = await escopo.selectFrom(moves, eq(moves.id, movimentoId)).limit(1);
        if (!original) throw new NotFoundException("Movimento não encontrado nesta empresa.");

        const linha = original as typeof moves.$inferSelect;

        // Estornar um estorno duas vezes desfaria o desfazer, e o historico
        // viraria um vaivem que ninguem consegue ler. Uma vez basta.
        const [jaEstornado] = await tx
          .select({ id: moves.id })
          .from(moves)
          .where(and(eq(moves.companyId, ator.companyId), eq(moves.reversesId, movimentoId)))
          .limit(1);
        if (jaEstornado) {
          throw new BadRequestException("Este movimento já foi estornado.");
        }

        // Estornar UMA perna de transferencia estornaria meia transferencia: a
        // mercadoria voltaria para a origem sem sair do destino, e os dois
        // depositos passariam a ter a mesma unidade. As duas pernas voltam
        // juntas, na mesma transacao, como foram.
        if (linha.transferId) {
          return this.estornarTransferencia(tx, ator, linha.transferId, motivo);
        }

        const id = uuidv7();
        await escopo.insertInto(moves, {
          id,
          warehouseId: linha.warehouseId,
          productId: linha.productId,
          kind: tipoDoEstorno(linha.kind as TipoDeMovimento),
          quantity: linha.quantity,
          // O estorno de uma ENTRADA e uma saida, e saida nao leva custo: ela
          // consome a media. Repetir o custo aqui a distorceria.
          unitCost: null,
          origin: "reversal",
          reversesId: movimentoId,
          notes: motivo ?? null,
          occurredAt: new Date(),
          createdAt: new Date(),
          createdBy: ator.userId,
        });

        const saldo = await this.saldoDe(tx, ator.companyId, linha.warehouseId, linha.productId);

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "inventory.move.reverse",
          entityType: "inventory_move",
          entityId: id,
          before: { movimento: movimentoId, quantidade: linha.quantity },
          after: { saldoDepois: saldo },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return {
          id,
          kind: tipoDoEstorno(linha.kind as TipoDeMovimento),
          quantity: linha.quantity,
          saldoDepois: saldo,
        };
      },
      ator.userId,
    ).catch((erro) => this.conflitoDeEstornoOuSaldo(erro));
  }

  /** O historico de um produto, do mais recente para o mais antigo. */
  async historico(
    ator: Ator,
    productId: string,
    limite = 100,
  ): Promise<readonly LinhaDoHistorico[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const linhas = await tx
          .select({
            id: moves.id,
            kind: moves.kind,
            quantity: moves.quantity,
            unitCost: moves.unitCost,
            origin: moves.origin,
            notes: moves.notes,
            reversesId: moves.reversesId,
            transferId: moves.transferId,
            occurredAt: moves.occurredAt,
            warehouseId: moves.warehouseId,
            warehouseName: warehouses.name,
          })
          .from(moves)
          .innerJoin(warehouses, eq(warehouses.id, moves.warehouseId))
          .where(and(eq(moves.companyId, ator.companyId), eq(moves.productId, productId)))
          .orderBy(desc(moves.occurredAt), desc(moves.id))
          .limit(limite);

        return linhas.map((l) => ({ ...l, kind: l.kind as TipoDeMovimento }));
      },
      ator.userId,
    );
  }

  /**
   * A corrida que a consulta previa nao pega.
   *
   * Dois cliques no botao de estornar - ou dois operadores ao mesmo tempo -
   * passariam os dois pela conferencia, e o movimento de 10 voltaria 20. Quem
   * garante de verdade e o indice unico em `reverses_id` (migration 0004); aqui
   * a violacao dele vira a mesma mensagem da conferencia, em vez de um 500.
   */
  private conflitoDeEstornoOuSaldo(erro: unknown): never {
    if (violouUnicidade(erro)) {
      throw new BadRequestException("Este movimento já foi estornado.");
    }
    return conflitoDeSaldo(erro);
  }

  /** As duas pernas de uma transferencia, estornadas juntas. */
  private async estornarTransferencia(
    tx: Executor,
    ator: Ator,
    transferId: string,
    motivo?: string,
  ): Promise<MovimentoRegistrado> {
    const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
    const pernas = await tx
      .select()
      .from(moves)
      .where(and(eq(moves.companyId, ator.companyId), eq(moves.transferId, transferId)));

    const novoGrupo = uuidv7();
    let ultimo = "";
    let saldo = "0";
    // A ENTRADA do destino sai primeiro, pelo mesmo motivo da transferencia: se
    // o destino nao tiver a mercadoria, a transacao inteira cai antes de a
    // origem receber de volta.
    //
    // Particao explicita, e nao `sort`: um comparador que so olha o primeiro
    // argumento devolve uma ordem indefinida, e aqui a ordem decide o que
    // acontece quando falta saldo - ela nao pode depender de sorte.
    const ordenadas = [
      ...pernas.filter((p) => p.kind === "transfer_in"),
      ...pernas.filter((p) => p.kind !== "transfer_in"),
    ];
    for (const perna of ordenadas) {
      ultimo = uuidv7();
      await escopo.insertInto(moves, {
        id: ultimo,
        warehouseId: perna.warehouseId,
        productId: perna.productId,
        kind: tipoDoEstorno(perna.kind as TipoDeMovimento),
        quantity: perna.quantity,
        unitCost: null,
        origin: "reversal",
        reversesId: perna.id,
        transferId: novoGrupo,
        notes: motivo ?? null,
        occurredAt: new Date(),
        createdAt: new Date(),
        createdBy: ator.userId,
      });
      saldo = await this.saldoDe(tx, ator.companyId, perna.warehouseId, perna.productId);
    }

    await recordAudit(tx, {
      companyId: ator.companyId,
      userId: ator.userId,
      action: "inventory.transfer.reverse",
      entityType: "inventory_transfer",
      entityId: transferId,
      after: { estornoDe: transferId, pernas: pernas.length },
      ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
    });

    return {
      id: ultimo,
      kind: "transfer_out",
      quantity: pernas[0]?.quantity ?? "0",
      saldoDepois: saldo,
    };
  }

  /** O deposito existe, esta ativo e e desta empresa? */
  private async exigirDeposito(escopo: ScopedDb, warehouseId: string): Promise<void> {
    const [deposito] = await escopo
      .selectFrom(warehouses, and(eq(warehouses.id, warehouseId), isNull(warehouses.deletedAt))!)
      .limit(1);
    if (!deposito) throw new NotFoundException("Depósito não encontrado nesta empresa.");
    if (!(deposito as typeof warehouses.$inferSelect).isActive) {
      throw new BadRequestException("Depósito inativo não recebe movimento.");
    }
  }

  /** O custo medio de um produto num deposito, ou "0" se ele ainda nao tem saldo. */
  private async custoMedioDe(
    tx: Executor,
    companyId: string,
    warehouseId: string,
    productId: string,
  ): Promise<string> {
    const [linha] = await tx
      .select({ averageCost: balances.averageCost })
      .from(balances)
      .where(
        and(
          eq(balances.companyId, companyId),
          eq(balances.warehouseId, warehouseId),
          eq(balances.productId, productId),
        ),
      )
      .limit(1);
    const custo = linha?.averageCost ?? "0";
    return Number.parseFloat(custo) > 0 ? custo : "0";
  }

  /** O saldo depois do movimento, lido de volta do banco - nunca calculado aqui. */
  private async saldoDe(
    tx: Executor,
    companyId: string,
    warehouseId: string,
    productId: string,
  ): Promise<string> {
    const [saldo] = await tx
      .select({ quantity: balances.quantity })
      .from(balances)
      .where(
        and(
          eq(balances.companyId, companyId),
          eq(balances.warehouseId, warehouseId),
          eq(balances.productId, productId),
        ),
      )
      .limit(1);
    return saldo?.quantity ?? "0";
  }
}
