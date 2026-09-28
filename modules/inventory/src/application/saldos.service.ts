import { Inject, Injectable } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { withTenantTransaction, type Database, type Executor } from "@nexora/core";
import { and, asc, count, eq, isNotNull, sql, type SQL } from "drizzle-orm";
import { saoIguais } from "../domain/quantidade.js";
import { balances, warehouses } from "../schema/inventory.js";
import type { Ator } from "./movimentos.service.js";
import { CATALOGO_DE_PRODUTOS, type CatalogoDeProdutos } from "./ports.js";

export interface LinhaDeSaldo {
  readonly warehouseId: string;
  readonly warehouseName: string;
  readonly productId: string;
  /** Vem do Cadastros pela porta: a tela mostra nome, e nao identificador. */
  readonly sku: string;
  readonly productName: string;
  readonly unitCode: string;
  readonly quantity: string;
  readonly averageCost: string;
  readonly minimum: string | null;
  readonly maximum: string | null;
}

/** Pagina pedida pela borda. O limite maximo e do servico, e nao do cliente. */
export interface Paginacao {
  readonly page?: number;
  readonly pageSize?: number;
}

export interface PaginaDeSaldos {
  readonly items: readonly LinhaDeSaldo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface DivergenciaDeSaldo {
  readonly warehouseId: string;
  readonly productId: string;
  readonly saldoMaterializado: string;
  readonly somaDoLivro: string;
}

export interface RelatorioDaReconciliacao {
  readonly conferidos: number;
  readonly divergentes: readonly DivergenciaDeSaldo[];
  readonly corrigidos: number;
}

/**
 * Consulta de saldo, e a rotina que o reconcilia com o livro.
 *
 * O saldo materializado e mantido pelo gatilho do banco, e por isso ele NAO
 * deveria divergir nunca. A reconciliacao existe assim mesmo, por uma razao
 * pratica: um banco restaurado de backup parcial, uma migration futura escrita
 * errada ou uma carga feita fora da aplicacao sao coisas que acontecem em
 * instalacao de cliente. Ter a resposta pronta - e ela dizer "nenhuma
 * divergencia" - e o que permite descartar o estoque como suspeito em cinco
 * minutos, em vez de passar o dia provando que ele esta certo.
 */
@Injectable()
export class SaldosService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_DE_PRODUTOS) private readonly catalogo: CatalogoDeProdutos,
  ) {}

  /** Saldo de um produto, em todos os depositos. */
  async doProduto(ator: Ator, productId: string, pagina?: Paginacao): Promise<PaginaDeSaldos> {
    return this.consultar(
      ator,
      and(eq(balances.companyId, ator.companyId), eq(balances.productId, productId))!,
      pagina,
    );
  }

  /** O saldo de um deposito inteiro - a tela de estoque. */
  async doDeposito(ator: Ator, warehouseId: string, pagina?: Paginacao): Promise<PaginaDeSaldos> {
    return this.consultar(
      ator,
      and(eq(balances.companyId, ator.companyId), eq(balances.warehouseId, warehouseId))!,
      pagina,
    );
  }

  /**
   * O que esta abaixo do minimo.
   *
   * A pergunta que faz o modulo valer a pena no dia a dia: nao "quanto tem",
   * mas "o que preciso comprar". Sem ela, o minimo cadastrado e um numero que
   * ninguem olha.
   */
  async abaixoDoMinimo(ator: Ator, pagina?: Paginacao): Promise<PaginaDeSaldos> {
    return this.consultar(
      ator,
      and(
        eq(balances.companyId, ator.companyId),
        isNotNull(balances.minimum),
        sql`${balances.quantity} < ${balances.minimum}`,
      )!,
      pagina,
    );
  }

  /**
   * A consulta, paginada, e o enriquecimento com o que vem do Cadastros.
   *
   * PAGINADA porque o deposito de um cliente com 200 mil produtos nao cabe numa
   * resposta - e a versao sem limite ainda mandava a lista inteira de uma vez
   * para a porta do catalogo, transformando uma tela lenta em duas.
   *
   * O nome do produto e pedido em LOTE, depois da consulta: uma pergunta por
   * linha seriam duzentas idas ao banco numa pagina de duzentas linhas. E o
   * `INNER JOIN` com a tabela do outro modulo, que seria o caminho curto, e
   * justamente o que a fronteira entre modulos proibe.
   */
  private async consultar(
    ator: Ator,
    filtro: SQL,
    pagina: Paginacao = {},
  ): Promise<PaginaDeSaldos> {
    const page = Math.max(1, pagina.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, pagina.pageSize ?? 50));

    const { linhas, total } = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        // Contagem e pagina na MESMA transacao e com o MESMO filtro: contar
        // fora dela devolveria um total que nao corresponde a lista quando
        // alguem lanca no meio, e a paginacao passaria a pular ou repetir.
        const [contagem] = await tx.select({ total: count() }).from(balances).where(filtro);
        const linhas = await tx
          .select({
            warehouseId: balances.warehouseId,
            warehouseName: warehouses.name,
            productId: balances.productId,
            quantity: balances.quantity,
            averageCost: balances.averageCost,
            minimum: balances.minimum,
            maximum: balances.maximum,
          })
          .from(balances)
          .innerJoin(warehouses, eq(warehouses.id, balances.warehouseId))
          .where(filtro)
          .orderBy(asc(warehouses.name), asc(balances.productId))
          .limit(pageSize)
          .offset((page - 1) * pageSize);
        return { linhas, total: Number(contagem?.total ?? 0) };
      },
      ator.userId,
    );

    const produtos = await this.catalogo.paraExibir(
      ator.companyId,
      linhas.map((l) => l.productId),
    );

    return {
      page,
      pageSize,
      total,
      items: linhas.map((l) => {
        const produto = produtos.get(l.productId);
        return {
          ...l,
          sku: produto?.sku ?? "",
          // Produto sem cadastro visivel nao pode sumir da tela de estoque: o
          // saldo dele existe, e esconde-lo faria a soma da tela discordar do
          // banco sem explicacao.
          productName: produto?.name ?? "(produto removido do cadastro)",
          unitCode: produto?.unitCode ?? "",
        };
      }),
    };
  }

  async definirLimites(
    ator: Ator,
    warehouseId: string,
    productId: string,
    limites: { readonly minimo?: string | null; readonly maximo?: string | null },
  ): Promise<void> {
    // Campo AUSENTE e "nao mexa"; campo vazio e "apague". Gravar os dois
    // sempre - o que estava aqui - fazia salvar o minimo apagar o maximo em
    // silencio, que e exatamente o defeito que a Fase 5 corrigiu no PATCH.
    const mexeNoMinimo = limites.minimo !== undefined;
    const mexeNoMaximo = limites.maximo !== undefined;
    if (!mexeNoMinimo && !mexeNoMaximo) return;

    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await tx.execute(sql`
          INSERT INTO inventory_balances
            (company_id, warehouse_id, product_id, quantity, average_cost, minimum, maximum, updated_at)
          VALUES (${ator.companyId}, ${warehouseId}, ${productId}, 0, 0,
                  ${limites.minimo ?? null}, ${limites.maximo ?? null}, now())
          ON CONFLICT (company_id, warehouse_id, product_id) DO UPDATE
          SET minimum = ${mexeNoMinimo ? sql`${limites.minimo ?? null}` : sql`inventory_balances.minimum`},
              maximum = ${mexeNoMaximo ? sql`${limites.maximo ?? null}` : sql`inventory_balances.maximum`},
              updated_at = now()
        `);
      },
      ator.userId,
    );
  }

  /**
   * Compara o saldo materializado com a SOMA DO LIVRO, linha a linha.
   *
   * A soma do livro e a verdade; o saldo e uma conta sobre ela. Com
   * `corrigir`, a rotina reescreve o saldo divergente a partir do livro - nunca
   * o contrario, porque um livro "corrigido" para bater com um saldo errado
   * apagaria justamente o documento que explica a diferenca.
   */
  async reconciliar(ator: Ator, corrigir = false): Promise<RelatorioDaReconciliacao> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        // Uma consulta so, e do lado do banco: trazer um milhao de movimentos
        // para somar em JavaScript custaria a memoria do processo e daria a
        // resposta errada de qualquer forma, porque o livro muda enquanto se
        // soma. Aqui as duas leituras acontecem na MESMA transacao.
        const { rows } = await tx.execute<{
          warehouse_id: string;
          product_id: string;
          saldo: string;
          soma: string;
        }>(sql`
          WITH somado AS (
            SELECT warehouse_id,
                   product_id,
                   SUM(CASE WHEN kind IN ('in', 'adjust_in', 'transfer_in')
                            THEN quantity ELSE -quantity END) AS soma
            FROM inventory_moves
            WHERE company_id = ${ator.companyId}
            GROUP BY warehouse_id, product_id
          )
          SELECT COALESCE(b.warehouse_id, s.warehouse_id) AS warehouse_id,
                 COALESCE(b.product_id, s.product_id)     AS product_id,
                 COALESCE(b.quantity, 0)                  AS saldo,
                 COALESCE(s.soma, 0)                      AS soma
          FROM inventory_balances b
          FULL OUTER JOIN somado s
            ON s.warehouse_id = b.warehouse_id AND s.product_id = b.product_id
          WHERE b.company_id = ${ator.companyId} OR b.company_id IS NULL
        `);

        const divergentes: DivergenciaDeSaldo[] = [];
        for (const linha of rows) {
          // `saoIguais`, e nao `Number(...)`: `numeric(18,6)` guarda mais
          // precisao do que o ponto flutuante binario representa, e uma
          // divergencia de um milionesimo - justamente a que ninguem acha -
          // seria arredondada para "igual" e a rotina diria que esta tudo bem.
          if (saoIguais(linha.saldo, linha.soma)) continue;
          divergentes.push({
            warehouseId: linha.warehouse_id,
            productId: linha.product_id,
            saldoMaterializado: linha.saldo,
            somaDoLivro: linha.soma,
          });
        }

        let corrigidos = 0;
        if (corrigir && divergentes.length > 0) {
          corrigidos = await this.reescreverDoLivro(tx, ator.companyId, divergentes);
        }

        return { conferidos: rows.length, divergentes, corrigidos };
      },
      ator.userId,
    );
  }

  /**
   * Reescreve os saldos divergentes a partir do livro, SEM gravar numero velho.
   *
   * A versao anterior gravava, num laco, a soma lida na consulta de cima. Nada
   * travava as linhas de saldo entre a leitura e a escrita: se a rotina achava
   * 5.000 divergencias e o PDV vendia 3 unidades de um produto no meio, o
   * gatilho do movimento decrementava o saldo certo, e segundos depois o laco
   * chegava naquele produto e gravava a soma de ANTES da venda. As 3 unidades
   * voltavam ao saldo, o movimento existia no livro sem efeito nenhum - e a
   * proxima execucao acusava a mesma divergencia, e o operador concluia que "o
   * doctor nao corrige". E a aplicacao escrevendo valor derivado com dado velho
   * (CLAUDE.md, defeito 4), pelo avesso.
   *
   * A ordem e o que resolve, e ela depende do `READ COMMITTED`, em que cada
   * INSTRUCAO enxerga o que ja estava confirmado quando ela comecou:
   *
   *   1. TRAVA as linhas de saldo. Um movimento cujo gatilho ja tocou uma delas
   *      termina antes (esperamos por ele); um que ainda nao tocou vai esperar
   *      por nos.
   *   2. So entao SOMA o livro, numa instrucao nova. O movimento que terminou
   *      no passo 1 esta na soma; o que esta esperando nao esta - e ele aplica
   *      o proprio delta por cima do saldo corrigido quando nos confirmarmos,
   *      que e o certo.
   *
   * Duas instrucoes para todas as divergencias, e nao duas por divergencia: o
   * laco anterior fazia uma ida ao banco por linha, com a conexao presa o tempo
   * todo.
   *
   * Limite conhecido: um saldo que AINDA NAO TEM LINHA nao tem o que travar. Se
   * o primeiro movimento daquele produto no deposito chegar exatamente durante
   * esta instrucao, a soma pode nao o incluir. E o caso de um produto que
   * divergia sem nunca ter tido saldo gravado - raro o bastante para nao
   * justificar trava por tabela, e a proxima execucao o acusa de novo.
   */
  private async reescreverDoLivro(
    tx: Executor,
    companyId: string,
    divergentes: readonly DivergenciaDeSaldo[],
  ): Promise<number> {
    const alvos = sql.join(
      divergentes.map((d) => sql`(${d.warehouseId}::uuid, ${d.productId}::uuid)`),
      sql`, `,
    );

    // 1. a trava
    await tx.execute(sql`
      SELECT 1 FROM inventory_balances
       WHERE company_id = ${companyId}
         AND (warehouse_id, product_id) IN (${alvos})
       ORDER BY warehouse_id, product_id
         FOR UPDATE
    `);

    // 2. a soma, numa instrucao NOVA - depois da trava, e nao antes dela
    const { rows } = await tx.execute<{ product_id: string }>(sql`
      WITH alvo (warehouse_id, product_id) AS (VALUES ${alvos}),
      somado AS (
        SELECT a.warehouse_id, a.product_id,
               COALESCE(SUM(CASE WHEN m.kind IN ('in', 'adjust_in', 'transfer_in')
                                 THEN m.quantity ELSE -m.quantity END), 0) AS soma
          FROM alvo a
          LEFT JOIN inventory_moves m
            ON m.company_id = ${companyId}
           AND m.warehouse_id = a.warehouse_id
           AND m.product_id = a.product_id
         GROUP BY a.warehouse_id, a.product_id
      )
      INSERT INTO inventory_balances
        (company_id, warehouse_id, product_id, quantity, average_cost, updated_at)
      SELECT ${companyId}, warehouse_id, product_id, soma, 0, now() FROM somado
      ON CONFLICT (company_id, warehouse_id, product_id) DO UPDATE
      SET quantity = EXCLUDED.quantity, updated_at = now()
      RETURNING product_id
    `);
    return rows.length;
  }
}
