import { DATABASE } from "@nexora/api-kit";
import { Global, Inject, Injectable, Module } from "@nestjs/common";
import { companies, withTenantTransaction, type Database } from "@nexora/core";
import { InventoryModule, MovimentosService, warehouses } from "@nexora/module-inventory";
import { partners, precosParaCliente, products, units } from "@nexora/module-registry";
import {
  CATALOGO_PARA_VENDA,
  ESTOQUE_PARA_VENDA,
  type BaixaDeEstoque,
  type CatalogoParaVenda,
  type EstoqueParaVenda,
  type ProdutoParaVenda,
} from "@nexora/module-sales";
import { and, eq, inArray, isNull } from "drizzle-orm";

/**
 * As pontes de Vendas com Cadastros e Estoque.
 *
 * Elas moram AQUI, e nao dentro de nenhum dos tres modulos, e essa e a regra
 * inteira: um modulo nunca importa outro (MODULE_SYSTEM.md 6). Vendas declara o
 * que precisa - `CatalogoParaVenda` e `EstoqueParaVenda` - e a APLICACAO, que e
 * o unico lugar cujo trabalho e saber quais pecas existem nesta instalacao, liga
 * as pontas.
 *
 * Consequencia pratica: Vendas compila, testa e roda com dublês; e o dia em que
 * a mercadoria vier de um WMS externo, troca-se este arquivo, e mais nada.
 */
@Injectable()
export class CatalogoDoRegistryParaVenda implements CatalogoParaVenda {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async produto(companyId: string, productId: string): Promise<ProdutoParaVenda | null> {
    const encontrados = await this.produtos(companyId, [productId]);
    return encontrados.get(productId) ?? null;
  }

  async produtos(
    companyId: string,
    productIds: readonly string[],
    customerId?: string,
  ): Promise<ReadonlyMap<string, ProdutoParaVenda>> {
    if (productIds.length === 0) return new Map();

    return withTenantTransaction(this.db, companyId, async (tx) => {
      const linhas = await tx
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          unitCode: units.code,
          decimals: units.decimals,
          salePrice: products.salePrice,
          maxDiscountPercent: products.maxDiscountPercent,
          maxDiscountAmount: products.maxDiscountAmount,
        })
        .from(products)
        .innerJoin(units, eq(units.id, products.unitId))
        .where(
          and(
            eq(products.companyId, companyId),
            // Uma consulta so para a lista inteira: uma por item seriam
            // cinquenta idas ao banco num pedido de cinquenta linhas.
            inArray(products.id, [...new Set(productIds)]),
            // Produto removido nao entra em documento novo: o cadastro sumiu
            // da tela, e vende-lo criaria um pedido que ninguem consegue abrir.
            isNull(products.deletedAt),
          ),
        );

      // A tabela do cliente, na MESMA transacao: `precosParaCliente` recebe o
      // executor em vez de abrir outra (CLAUDE.md, defeito 2).
      let precos: ReadonlyMap<string, string | null> | null = null;
      if (customerId) {
        const [empresa] = await tx
          .select({ moeda: companies.baseCurrency })
          .from(companies)
          .where(eq(companies.id, companyId))
          .limit(1);
        precos = await precosParaCliente(
          tx,
          companyId,
          customerId,
          linhas,
          empresa?.moeda ?? "BRL",
        );
      }

      return new Map(
        linhas.map((l) => [
          l.id,
          {
            id: l.id,
            sku: l.sku,
            name: l.name,
            unitCode: l.unitCode,
            casasDaUnidade: l.decimals,
            salePrice: precos ? (precos.get(l.id) ?? null) : l.salePrice,
            teto:
              l.maxDiscountPercent !== null
                ? ({ tipo: "percent", valor: l.maxDiscountPercent } as const)
                : l.maxDiscountAmount !== null
                  ? ({ tipo: "amount", valor: l.maxDiscountAmount } as const)
                  : null,
          },
        ]),
      );
    });
  }

  async cliente(
    companyId: string,
    partnerId: string,
  ): Promise<{ id: string; name: string } | null> {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [linha] = await tx
        .select({ id: partners.id, name: partners.legalName, roles: partners.roles })
        .from(partners)
        .where(
          and(
            eq(partners.companyId, companyId),
            eq(partners.id, partnerId),
            isNull(partners.deletedAt),
          ),
        )
        .limit(1);

      // So quem e CLIENTE. Vender para um cadastro que existe apenas como
      // fornecedor e quase sempre o parceiro errado escolhido numa lista.
      if (!linha || !linha.roles.includes("customer")) return null;
      return { id: linha.id, name: linha.name };
    });
  }
}

@Injectable()
export class EstoqueDoInventoryParaVenda implements EstoqueParaVenda {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly movimentos: MovimentosService,
  ) {}

  async baixar(
    ator: { companyId: string; userId: string },
    referenciaId: string,
    itens: readonly BaixaDeEstoque[],
  ): Promise<void> {
    // Um movimento por item, com a venda como documento de origem: o historico
    // do produto passa a responder "saiu na venda tal", sem que o Estoque
    // precise conhecer o modulo de Vendas.
    //
    // Em LOTE, numa transacao so, como a porta exige. Um `registrar` por item
    // parecia igual e nao era: uma recusa de saldo na terceira linha deixava as
    // duas primeiras baixadas para sempre, e a mercadoria delas sumia do
    // sistema no meio de uma entrega.
    await this.movimentos.registrarLote(
      ator,
      itens.map((item) => ({
        warehouseId: item.warehouseId,
        productId: item.productId,
        kind: "out" as const,
        quantity: item.quantity,
      })),
      { origin: "sale", referenceId: referenciaId },
    );
  }

  async devolver(
    ator: { companyId: string; userId: string },
    referenciaId: string,
    itens: readonly BaixaDeEstoque[],
  ): Promise<void> {
    await this.movimentos.registrarLote(
      ator,
      itens.map((item) => ({
        warehouseId: item.warehouseId,
        productId: item.productId,
        kind: "in" as const,
        quantity: item.quantity,
        notes: "Devolução de venda",
      })),
      { origin: "sale", referenceId: referenciaId },
    );
  }

  async depositoAtivo(companyId: string, warehouseId: string): Promise<boolean> {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [linha] = await tx
        .select({ isActive: warehouses.isActive })
        .from(warehouses)
        .where(
          and(
            eq(warehouses.companyId, companyId),
            eq(warehouses.id, warehouseId),
            isNull(warehouses.deletedAt),
          ),
        )
        .limit(1);
      return Boolean(linha?.isActive);
    });
  }
}

/**
 * Global porque Vendas injeta os tokens sem importar este modulo.
 *
 * Se uma ponte nao estiver registrada, a injecao falha na PARTIDA, e nao na
 * primeira requisicao - que e onde se quer descobrir que faltou ligar um fio.
 */
@Global()
@Module({
  // O `MovimentosService` vem do modulo de Estoque: e ele que sabe lancar no
  // livro, e a ponte apenas o chama em nome de um documento de venda. Reimplementar
  // a baixa aqui criaria um segundo caminho para escrever no estoque - e o
  // modulo inteiro existe para que exista um so.
  imports: [InventoryModule],
  providers: [
    { provide: CATALOGO_PARA_VENDA, useClass: CatalogoDoRegistryParaVenda },
    { provide: ESTOQUE_PARA_VENDA, useClass: EstoqueDoInventoryParaVenda },
  ],
  exports: [CATALOGO_PARA_VENDA, ESTOQUE_PARA_VENDA],
})
export class PontesDeVendaModule {}
