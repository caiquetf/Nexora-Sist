import { Inject, Injectable } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { somarDecimais, withTenantTransaction, type Database } from "@nexora/core";
import { sql } from "drizzle-orm";
import type { ListLossesQuery, LossInput } from "../api/estoque.dto.js";
import { MovimentosService, type Ator, type MovimentoRegistrado } from "./movimentos.service.js";
import { CATALOGO_DE_PRODUTOS, type CatalogoDeProdutos } from "./ports.js";

export interface LinhaDeQuebra {
  readonly id: string;
  readonly occurredAt: Date;
  readonly productId: string;
  readonly sku: string;
  readonly productName: string;
  readonly warehouseName: string;
  readonly quantity: string;
  /** Custo medio no dia da quebra, congelado pelo gatilho (migration 0006). */
  readonly unitCost: string;
  readonly total: string;
  readonly reason: string;
  readonly createdBy: string | null;
  /** Estornada: registrada por engano e desfeita. Fica na lista, fora do total. */
  readonly reversed: boolean;
}

export interface RelatorioDeQuebras {
  readonly from: string;
  readonly to: string;
  readonly items: readonly LinhaDeQuebra[];
  readonly totalQuantity: string;
  readonly totalCost: string;
}

/**
 * O fuso das datas do relatorio.
 *
 * Fixo, e nao do servidor: a loja abre e fecha no horario de Brasilia, e o
 * notebook pode estar configurado em UTC. Sem o fuso, a quebra das 22h do dia
 * 31 cairia no mes seguinte. Quando houver fuso por empresa, ele entra aqui.
 */
const FUSO = "America/Sao_Paulo";

/**
 * Quebra e avaria.
 *
 * O lancamento passa por `registrar`, como todo movimento: o saldo e o custo
 * continuam sendo do gatilho, e a quebra respeita a politica de saldo negativo
 * do deposito como qualquer saida.
 */
@Injectable()
export class QuebrasService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly movimentos: MovimentosService,
    @Inject(CATALOGO_DE_PRODUTOS) private readonly catalogo: CatalogoDeProdutos,
  ) {}

  registrar(ator: Ator, entrada: LossInput): Promise<MovimentoRegistrado> {
    return this.movimentos.registrar(ator, {
      warehouseId: entrada.warehouseId,
      productId: entrada.productId,
      kind: "loss",
      quantity: entrada.quantity,
      origin: "manual",
      notes: entrada.reason,
      ...(entrada.occurredAt ? { occurredAt: entrada.occurredAt } : {}),
    });
  }

  async relatorio(ator: Ator, consulta: ListLossesQuery): Promise<RelatorioDeQuebras> {
    const linhas = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const { rows } = await tx.execute<{
          id: string;
          occurred_at: Date;
          product_id: string;
          warehouse_name: string;
          quantity: string;
          unit_cost: string;
          total: string;
          notes: string;
          created_by: string | null;
          reversed: boolean;
        }>(sql`
          SELECT m.id, m.occurred_at, m.product_id,
                 w.name AS warehouse_name, m.quantity,
                 COALESCE(m.unit_cost, 0) AS unit_cost,
                 -- numeric(18,6) dos dois lados: o produto ja sai na escala do
                 -- banco, sem passar por ponto flutuante.
                 round(m.quantity * COALESCE(m.unit_cost, 0), 6) AS total,
                 m.notes, m.created_by,
                 -- Estornada e nao re-estornada: o estorno do estorno devolve a
                 -- quebra ao livro, e ela volta a contar.
                 EXISTS (
                   SELECT 1 FROM inventory_moves e
                    WHERE e.reverses_id = m.id
                      AND NOT EXISTS (SELECT 1 FROM inventory_moves r WHERE r.reverses_id = e.id)
                 ) AS reversed
            FROM inventory_moves m
            JOIN inventory_warehouses w ON w.id = m.warehouse_id
           WHERE m.company_id = ${ator.companyId}
             AND m.kind = 'loss'
             AND m.occurred_at >= (${consulta.from}::date)::timestamp AT TIME ZONE ${FUSO}
             AND m.occurred_at < ((${consulta.to}::date + 1))::timestamp AT TIME ZONE ${FUSO}
             ${consulta.warehouseId ? sql`AND m.warehouse_id = ${consulta.warehouseId}` : sql``}
           ORDER BY m.occurred_at DESC, m.id DESC
        `);

        return rows;
      },
      ator.userId,
    );

    // O nome do produto vem pela porta, e DEPOIS da transacao: a porta abre a
    // propria, e chama-la de dentro desta seguraria duas conexoes do pool por
    // requisicao (CLAUDE.md, defeito 2).
    const nomes = await this.catalogo.paraExibir(ator.companyId, [
      ...new Set(linhas.map((r) => r.product_id)),
    ]);

    const validas = linhas.filter((r) => !r.reversed);
    return {
      from: consulta.from,
      to: consulta.to,
      items: linhas.map((r) => {
        const produto = nomes.get(r.product_id);
        return {
          id: r.id,
          occurredAt: new Date(r.occurred_at),
          productId: r.product_id,
          // Produto removido do cadastro continua na lista: a quebra aconteceu.
          sku: produto?.sku ?? "",
          productName: produto?.name ?? "",
          warehouseName: r.warehouse_name,
          quantity: String(r.quantity),
          unitCost: String(r.unit_cost),
          total: String(r.total),
          reason: r.notes,
          createdBy: r.created_by,
          reversed: r.reversed,
        };
      }),
      totalQuantity: somarDecimais(validas.map((r) => String(r.quantity))),
      totalCost: somarDecimais(validas.map((r) => String(r.total))),
    };
  }
}
