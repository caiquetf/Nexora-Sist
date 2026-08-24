import { Inject, Injectable } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { withTenantTransaction, type Database } from "@nexora/core";
import { and, asc, eq, isNotNull, sql, type SQL } from "drizzle-orm";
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
  async doProduto(ator: Ator, productId: string): Promise<readonly LinhaDeSaldo[]> {
    return this.consultar(
      ator,
      and(eq(balances.companyId, ator.companyId), eq(balances.productId, productId))!,
    );
  }

  /** O saldo de um deposito inteiro - a tela de estoque. */
  async doDeposito(ator: Ator, warehouseId: string): Promise<readonly LinhaDeSaldo[]> {
    return this.consultar(
      ator,
      and(eq(balances.companyId, ator.companyId), eq(balances.warehouseId, warehouseId))!,
    );
  }

  /**
   * O que esta abaixo do minimo.
   *
   * A pergunta que faz o modulo valer a pena no dia a dia: nao "quanto tem",
   * mas "o que preciso comprar". Sem ela, o minimo cadastrado e um numero que
   * ninguem olha.
   */
  async abaixoDoMinimo(ator: Ator): Promise<readonly LinhaDeSaldo[]> {
    return this.consultar(
      ator,
      and(
        eq(balances.companyId, ator.companyId),
        isNotNull(balances.minimum),
        sql`${balances.quantity} < ${balances.minimum}`,
      )!,
    );
  }

  /**
   * A consulta, e o enriquecimento com o que vem do Cadastros.
   *
   * O nome do produto e pedido em LOTE pela porta, depois da consulta: uma
   * pergunta por linha seriam duzentas idas ao banco numa tela de duzentas
   * linhas. E o `INNER JOIN` com a tabela do outro modulo, que seria o caminho
   * curto, e justamente o que a fronteira entre modulos proibe.
   */
  private async consultar(ator: Ator, filtro: SQL): Promise<readonly LinhaDeSaldo[]> {
    const linhas = await withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        tx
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
          .orderBy(asc(warehouses.name)),
      ator.userId,
    );

    const produtos = await this.catalogo.paraExibir(
      ator.companyId,
      linhas.map((l) => l.productId),
    );

    return linhas.map((l) => {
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
    });
  }

  /**
   * Define minimo e maximo do produto NESTE deposito.
   *
   * Gravar direto na linha de saldo, e nao numa tabela a parte: o limite e uma
   * propriedade do par produto-deposito, e uma tabela separada obrigaria a
   * juntar as duas em toda consulta de alerta - que e justamente a consulta que
   * precisa ser barata para rodar sozinha.
   *
   * A linha pode nem existir ainda: define-se o minimo de um produto que nunca
   * teve movimento, e e assim que se prepara a reposicao antes da primeira
   * compra.
   */
  async definirLimites(
    ator: Ator,
    warehouseId: string,
    productId: string,
    minimo: string | null,
    maximo: string | null,
  ): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await tx.execute(sql`
          INSERT INTO inventory_balances
            (company_id, warehouse_id, product_id, quantity, average_cost, minimum, maximum, updated_at)
          VALUES (${ator.companyId}, ${warehouseId}, ${productId}, 0, 0, ${minimo}, ${maximo}, now())
          ON CONFLICT (company_id, warehouse_id, product_id) DO UPDATE
          SET minimum = ${minimo}, maximum = ${maximo}, updated_at = now()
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
          if (Number(linha.saldo) === Number(linha.soma)) continue;
          divergentes.push({
            warehouseId: linha.warehouse_id,
            productId: linha.product_id,
            saldoMaterializado: linha.saldo,
            somaDoLivro: linha.soma,
          });
        }

        let corrigidos = 0;
        if (corrigir) {
          for (const divergencia of divergentes) {
            await tx.execute(sql`
              INSERT INTO inventory_balances
                (company_id, warehouse_id, product_id, quantity, average_cost, updated_at)
              VALUES (${ator.companyId}, ${divergencia.warehouseId}, ${divergencia.productId},
                      ${divergencia.somaDoLivro}, 0, now())
              ON CONFLICT (company_id, warehouse_id, product_id) DO UPDATE
              SET quantity = ${divergencia.somaDoLivro}, updated_at = now()
            `);
            corrigidos += 1;
          }
        }

        return { conferidos: rows.length, divergentes, corrigidos };
      },
      ator.userId,
    );
  }
}
