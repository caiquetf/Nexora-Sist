import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, asc, count, eq, inArray, isNull } from "drizzle-orm";
import type { CreatePriceTableInput, UpdatePriceTableInput } from "../api/tabelas-de-preco.dto.js";
import { precoParaOCliente, type TabelaDoCliente } from "../domain/tabela-de-preco.js";
import { partners } from "../schema/partners.js";
import { priceTableItems, priceTables, products } from "../schema/products.js";
import { violouUnicidade } from "./erros.js";
import type { Ator } from "./partners.service.js";

/**
 * Tabelas de preco: "Paroquias", "Revenda".
 *
 * Mexer aqui e mexer em preco, entao a permissao e a de quem edita o preco do
 * produto (`registry.product.manage`). Vale tambem para ESCOLHER a tabela de um
 * cliente: dar a tabela de revenda a quem compra no balcao e dar desconto, e
 * quem so cadastra cliente (`partner.manage`, operador) nao concede desconto.
 */

export interface TabelaDePreco {
  readonly id: string;
  readonly name: string;
  readonly adjustmentPercent: string;
  readonly isActive: boolean;
  readonly notes: string | null;
  /** Quantos produtos tem preco fixo nela. */
  readonly itemCount: number;
  /** Quantos clientes a usam: a pergunta de quem pensa em desativar. */
  readonly customerCount: number;
}

export interface ItemDaTabela {
  readonly productId: string;
  readonly sku: string;
  readonly name: string;
  readonly salePrice: string | null;
  readonly price: string;
}

export interface TabelaDetalhada extends TabelaDePreco {
  readonly items: readonly ItemDaTabela[];
}

@Injectable()
export class TabelasDePrecoService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(ator: Ator): Promise<TabelaDePreco[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const tabelas = await tx
          .select()
          .from(priceTables)
          .where(eq(priceTables.companyId, ator.companyId))
          .orderBy(asc(priceTables.name));
        if (tabelas.length === 0) return [];
        const ids = tabelas.map((t) => t.id);

        // Duas contagens agrupadas, e nao uma por tabela: a lista inteira em
        // tres idas ao banco, quantas tabelas houver.
        const itens = await tx
          .select({ id: priceTableItems.tableId, n: count() })
          .from(priceTableItems)
          .where(
            and(
              eq(priceTableItems.companyId, ator.companyId),
              inArray(priceTableItems.tableId, ids),
            ),
          )
          .groupBy(priceTableItems.tableId);
        const clientes = await tx
          .select({ id: partners.priceTableId, n: count() })
          .from(partners)
          .where(
            and(
              eq(partners.companyId, ator.companyId),
              inArray(partners.priceTableId, ids),
              isNull(partners.deletedAt),
            ),
          )
          .groupBy(partners.priceTableId);

        const nItens = new Map(itens.map((l) => [l.id, l.n]));
        const nClientes = new Map(clientes.map((l) => [l.id, l.n]));
        return tabelas.map((t) => ({
          id: t.id,
          name: t.name,
          adjustmentPercent: t.adjustmentPercent,
          isActive: t.isActive,
          notes: t.notes,
          itemCount: nItens.get(t.id) ?? 0,
          customerCount: nClientes.get(t.id) ?? 0,
        }));
      },
      ator.userId,
    );
  }

  async get(ator: Ator, id: string): Promise<TabelaDetalhada> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) => this.detalhe(tx, ator.companyId, id),
      ator.userId,
    );
  }

  async create(ator: Ator, entrada: CreatePriceTableInput): Promise<TabelaDetalhada> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [criada] = await escopo
          .insertInto(priceTables, {
            name: entrada.name,
            adjustmentPercent: entrada.adjustmentPercent,
            notes: entrada.notes ?? null,
            createdBy: ator.userId,
          })
          .returning({ id: priceTables.id })
          .catch(conflito);

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.price_table.create",
          entityType: "registry_price_table",
          entityId: criada!.id,
          after: { name: entrada.name, adjustmentPercent: entrada.adjustmentPercent },
        });
        return this.detalhe(tx, ator.companyId, criada!.id);
      },
      ator.userId,
    );
  }

  async update(ator: Ator, id: string, entrada: UpdatePriceTableInput): Promise<TabelaDetalhada> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const antes = await this.detalhe(tx, ator.companyId, id);
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await escopo
          .update(
            priceTables,
            {
              ...(entrada.name !== undefined ? { name: entrada.name } : {}),
              ...(entrada.adjustmentPercent !== undefined
                ? { adjustmentPercent: entrada.adjustmentPercent }
                : {}),
              ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
              ...(entrada.notes !== undefined ? { notes: entrada.notes } : {}),
              updatedBy: ator.userId,
            },
            eq(priceTables.id, id),
          )
          .catch(conflito);

        // Auditoria com o antes: "quem mudou a revenda de -10% para -25%?" e
        // a pergunta que aparece quando a margem do mes nao fecha.
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.price_table.update",
          entityType: "registry_price_table",
          entityId: id,
          before: {
            name: antes.name,
            adjustmentPercent: antes.adjustmentPercent,
            isActive: antes.isActive,
          },
          after: entrada,
        });
        return this.detalhe(tx, ator.companyId, id);
      },
      ator.userId,
    );
  }

  /** Preco fixo de um produto na tabela. Grava ou substitui. */
  async definirItem(
    ator: Ator,
    tableId: string,
    productId: string,
    price: string,
  ): Promise<TabelaDetalhada> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.detalhe(tx, ator.companyId, tableId);
        const [produto] = await tx
          .select({ id: products.id })
          .from(products)
          .where(
            and(
              eq(products.companyId, ator.companyId),
              eq(products.id, productId),
              isNull(products.deletedAt),
            ),
          )
          .limit(1);
        if (!produto) throw new NotFoundException("Produto não encontrado nesta empresa.");

        // Upsert pela chave: dois cliques seguidos gravam o preco, e nao
        // estouram a chave primaria na segunda vez.
        await tx
          .insert(priceTableItems)
          .values({
            companyId: ator.companyId,
            tableId,
            productId,
            price,
            createdBy: ator.userId,
          })
          .onConflictDoUpdate({
            target: [priceTableItems.tableId, priceTableItems.productId],
            set: { price, updatedBy: ator.userId },
          });

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.price_table.item_set",
          entityType: "registry_price_table",
          entityId: tableId,
          after: { productId, price },
        });
        return this.detalhe(tx, ator.companyId, tableId);
      },
      ator.userId,
    );
  }

  async removerItem(ator: Ator, tableId: string, productId: string): Promise<TabelaDetalhada> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.detalhe(tx, ator.companyId, tableId);
        await tx
          .delete(priceTableItems)
          .where(
            and(
              eq(priceTableItems.companyId, ator.companyId),
              eq(priceTableItems.tableId, tableId),
              eq(priceTableItems.productId, productId),
            ),
          );
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.price_table.item_remove",
          entityType: "registry_price_table",
          entityId: tableId,
          after: { productId },
        });
        return this.detalhe(tx, ator.companyId, tableId);
      },
      ator.userId,
    );
  }

  /** A tabela do cliente; null volta ao preco de venda. */
  async definirDoCliente(
    ator: Ator,
    partnerId: string,
    tableId: string | null,
  ): Promise<{ partnerId: string; priceTableId: string | null }> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [antes] = await tx
          .select({ priceTableId: partners.priceTableId })
          .from(partners)
          .where(
            and(
              eq(partners.companyId, ator.companyId),
              eq(partners.id, partnerId),
              isNull(partners.deletedAt),
            ),
          )
          .limit(1);
        if (!antes) throw new NotFoundException("Parceiro não encontrado nesta empresa.");

        if (tableId !== null) {
          const tabela = await this.detalhe(tx, ator.companyId, tableId);
          // Desativada nao entra em cliente NOVO: ela nao vale, e o cadastro
          // diria que o cliente tem um preco que ele nao tem. Regravar a que ele
          // ja tem passa - a tela oferece a atual mesmo desativada, e salvar o
          // formulario sem mexer nela nao pode virar erro.
          if (!tabela.isActive && tableId !== antes.priceTableId) {
            throw new BadRequestException("Esta tabela está desativada.");
          }
        }

        await tx
          .update(partners)
          .set({ priceTableId: tableId, updatedBy: ator.userId })
          .where(and(eq(partners.companyId, ator.companyId), eq(partners.id, partnerId)));

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.partner.price_table",
          entityType: "registry_partner",
          entityId: partnerId,
          before: { priceTableId: antes.priceTableId },
          after: { priceTableId: tableId },
        });
        return { partnerId, priceTableId: tableId };
      },
      ator.userId,
    );
  }

  private async detalhe(tx: Executor, companyId: string, id: string): Promise<TabelaDetalhada> {
    const [tabela] = await tx
      .select()
      .from(priceTables)
      .where(and(eq(priceTables.companyId, companyId), eq(priceTables.id, id)))
      .limit(1);
    if (!tabela) throw new NotFoundException("Tabela de preço não encontrada.");

    const itens = await tx
      .select({
        productId: priceTableItems.productId,
        sku: products.sku,
        name: products.name,
        salePrice: products.salePrice,
        price: priceTableItems.price,
      })
      .from(priceTableItems)
      .innerJoin(
        products,
        and(
          eq(products.companyId, priceTableItems.companyId),
          eq(products.id, priceTableItems.productId),
        ),
      )
      .where(and(eq(priceTableItems.companyId, companyId), eq(priceTableItems.tableId, id)))
      .orderBy(asc(products.sku));

    const [clientes] = await tx
      .select({ n: count() })
      .from(partners)
      .where(
        and(
          eq(partners.companyId, companyId),
          eq(partners.priceTableId, id),
          isNull(partners.deletedAt),
        ),
      );

    return {
      id: tabela.id,
      name: tabela.name,
      adjustmentPercent: tabela.adjustmentPercent,
      isActive: tabela.isActive,
      notes: tabela.notes,
      itemCount: itens.length,
      customerCount: clientes?.n ?? 0,
      items: itens,
    };
  }
}

/**
 * Os precos de varios produtos para um cliente, numa transacao que ja existe.
 *
 * Recebe o executor, e nao abre transacao: quem chama (a ponte de Vendas) ja
 * esta dentro de uma, e abrir outra seria pegar uma segunda conexao do pool com
 * a primeira na mao (CLAUDE.md, defeito 2).
 *
 * Devolve o preco ja resolvido por produto - o fixo, o ajustado ou o de venda -,
 * para a venda nao precisar saber que tabela existe.
 */
export async function precosParaCliente(
  tx: Executor,
  companyId: string,
  customerId: string,
  produtos: readonly { readonly id: string; readonly salePrice: string | null }[],
  moeda: string,
): Promise<ReadonlyMap<string, string | null>> {
  const [cliente] = await tx
    .select({
      tableId: priceTables.id,
      isActive: priceTables.isActive,
      adjustmentPercent: priceTables.adjustmentPercent,
    })
    .from(partners)
    .innerJoin(
      priceTables,
      and(eq(priceTables.companyId, partners.companyId), eq(priceTables.id, partners.priceTableId)),
    )
    .where(and(eq(partners.companyId, companyId), eq(partners.id, customerId)))
    .limit(1);

  const ids = produtos.map((p) => p.id);
  const fixos =
    cliente && cliente.isActive && ids.length > 0
      ? await tx
          .select({ productId: priceTableItems.productId, price: priceTableItems.price })
          .from(priceTableItems)
          .where(
            and(
              eq(priceTableItems.companyId, companyId),
              eq(priceTableItems.tableId, cliente.tableId),
              inArray(priceTableItems.productId, ids),
            ),
          )
      : [];
  const fixoPorProduto = new Map(fixos.map((f) => [f.productId, f.price]));

  return new Map(
    produtos.map((p) => {
      const tabela: TabelaDoCliente | null = cliente
        ? {
            isActive: cliente.isActive,
            adjustmentPercent: cliente.adjustmentPercent,
            precoFixo: fixoPorProduto.get(p.id) ?? null,
          }
        : null;
      return [p.id, precoParaOCliente(p.salePrice, tabela, moeda)];
    }),
  );
}

function conflito(erro: unknown): never {
  if (violouUnicidade(erro)) {
    throw new ConflictException("Já existe uma tabela de preço com este nome.");
  }
  throw erro;
}
