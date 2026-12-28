import { DATABASE } from "@nexora/api-kit";
import { Global, Inject, Injectable, Module } from "@nestjs/common";
import { recordAudit, withTenantTransaction, type Database } from "@nexora/core";
import { InventoryModule, MovimentosService, warehouses } from "@nexora/module-inventory";
import { partners, products, units } from "@nexora/module-registry";
import {
  CATALOGO_PARA_COMPRA,
  ESTOQUE_PARA_COMPRA,
  type CatalogoParaCompra,
  type EntradaDeEstoque,
  type EstoqueParaCompra,
  type PrecoDaEntrada,
  type ProdutoParaCompra,
} from "@nexora/module-purchases";
import { and, eq, inArray, isNull } from "drizzle-orm";

/**
 * As pontes de Compras com Cadastros e Estoque.
 *
 * Elas moram AQUI, e nao dentro de nenhum dos tres modulos, e essa e a regra
 * inteira: um modulo nunca importa outro (MODULE_SYSTEM.md 6). Compras declara
 * o que precisa - `CatalogoParaCompra` e `EstoqueParaCompra` - e a APLICACAO,
 * que e o unico lugar cujo trabalho e saber quais pecas existem nesta
 * instalacao, liga as pontas.
 */
@Injectable()
export class CatalogoDoRegistryParaCompra implements CatalogoParaCompra {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async produto(companyId: string, productId: string): Promise<ProdutoParaCompra | null> {
    const encontrados = await this.produtos(companyId, [productId]);
    return encontrados.get(productId) ?? null;
  }

  async produtos(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoParaCompra>> {
    if (productIds.length === 0) return new Map();

    return withTenantTransaction(this.db, companyId, async (tx) => {
      const linhas = await tx
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          unitCode: units.code,
          decimals: units.decimals,
          costPrice: products.costPrice,
          purchasePrice: products.purchasePrice,
        })
        .from(products)
        .innerJoin(units, eq(units.id, products.unitId))
        .where(
          and(
            eq(products.companyId, companyId),
            // Uma consulta so para a lista inteira: uma por item seriam
            // cinquenta idas ao banco num pedido de cinquenta linhas.
            inArray(products.id, [...new Set(productIds)]),
            // Produto removido nao entra em documento novo: o cadastro sumiu da
            // tela, e compra-lo criaria um pedido que ninguem consegue abrir.
            isNull(products.deletedAt),
          ),
        );

      return new Map(
        linhas.map((l) => [
          l.id,
          {
            id: l.id,
            sku: l.sku,
            name: l.name,
            unitCode: l.unitCode,
            casasDaUnidade: l.decimals,
            // O pedido ao fornecedor sugere o que se PAGA a ele - o preco de
            // compra -, e nao o custo, que ja tem o frete e a taxa por cima.
            costPrice: l.purchasePrice ?? l.costPrice,
          },
        ]),
      );
    });
  }

  async fornecedor(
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

      // So quem e FORNECEDOR. Comprar de um cadastro que existe apenas como
      // cliente e quase sempre o parceiro errado escolhido numa lista, e o erro
      // so aparece na conciliacao - com um titulo a pagar no nome de quem devia
      // dinheiro para a empresa.
      if (!linha || !linha.roles.includes("supplier")) return null;
      return { id: linha.id, name: linha.name };
    });
  }

  /**
   * Os precos da nota no cadastro, numa transacao so e com auditoria por
   * produto - o preco de venda mudou, e quem perguntar "quem mudou e quando"
   * precisa achar a resposta no mesmo lugar em que acha a da ficha.
   *
   * So o preco de compra e o de venda: o custo e do gatilho do Cadastro
   * (registry:0010), que soma o custo financeiro de cada produto.
   */
  async atualizarPrecosDaEntrada(
    ator: { companyId: string; userId: string },
    itens: readonly PrecoDaEntrada[],
  ): Promise<void> {
    if (itens.length === 0) return;
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        for (const item of itens) {
          const [antes] = await tx
            .select({ purchasePrice: products.purchasePrice, salePrice: products.salePrice })
            .from(products)
            .where(and(eq(products.companyId, ator.companyId), eq(products.id, item.productId)))
            .limit(1);
          if (!antes) continue;
          const campos = {
            purchasePrice: item.purchasePrice,
            ...(item.salePrice ? { salePrice: item.salePrice } : {}),
            updatedBy: ator.userId,
          };
          await tx
            .update(products)
            .set(campos)
            .where(and(eq(products.companyId, ator.companyId), eq(products.id, item.productId)));
          await recordAudit(tx, {
            companyId: ator.companyId,
            userId: ator.userId,
            action: "registry.product.price_from_invoice",
            entityType: "product",
            entityId: item.productId,
            before: antes,
            after: {
              purchasePrice: item.purchasePrice,
              salePrice: item.salePrice ?? antes.salePrice,
            },
          });
        }
      },
      ator.userId,
    );
  }

  async fornecedores(
    companyId: string,
    partnerIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (partnerIds.length === 0) return new Map();

    return withTenantTransaction(this.db, companyId, async (tx) => {
      const linhas = await tx
        .select({ id: partners.id, name: partners.legalName })
        .from(partners)
        .where(
          and(eq(partners.companyId, companyId), inArray(partners.id, [...new Set(partnerIds)])),
        );
      // Sem `deletedAt` e sem filtro de papel: a pergunta e "como se chama quem
      // JA esta no documento". Um fornecedor removido do cadastro depois da
      // compra continua sendo o nome certo daquele pedido, e esconde-lo faria a
      // lista dizer "(fornecedor removido)" para uma compra que existe.
      return new Map(linhas.map((l) => [l.id, l.name]));
    });
  }
}

@Injectable()
export class EstoqueDoInventoryParaCompra implements EstoqueParaCompra {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly movimentos: MovimentosService,
  ) {}

  async entrar(
    ator: { companyId: string; userId: string },
    referenciaId: string,
    itens: readonly EntradaDeEstoque[],
  ): Promise<void> {
    // Em LOTE, numa transacao so, como a porta exige: um `registrar` por item
    // deixaria metade da remessa fora do estoque se a terceira linha falhasse -
    // e a mercadoria estaria no galpao sem estar no sistema.
    //
    // `unitCost` e o custo de AQUISICAO ja rateado, e nao o preco do
    // fornecedor: e ele que o Estoque usa para a media ponderada. Mandar o
    // preco puro faria o frete de toda compra desaparecer do custo, e a margem
    // de cada venda parecer melhor do que e.
    await this.movimentos.registrarLote(
      ator,
      itens.map((item) => ({
        warehouseId: item.warehouseId,
        productId: item.productId,
        kind: "in" as const,
        quantity: item.quantity,
        unitCost: item.unitCost,
      })),
      { origin: "purchase", referenceId: referenciaId },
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
 * Global porque Compras injeta os tokens sem importar este modulo.
 *
 * Se uma ponte nao estiver registrada, a injecao falha na PARTIDA, e nao na
 * primeira requisicao - que e onde se quer descobrir que faltou ligar um fio.
 */
@Global()
@Module({
  // O `MovimentosService` vem do modulo de Estoque: e ele que sabe lancar no
  // livro, e a ponte apenas o chama em nome de um recebimento. Reimplementar a
  // entrada aqui criaria um segundo caminho para escrever no estoque - e o
  // modulo inteiro existe para que exista um so.
  imports: [InventoryModule],
  providers: [
    { provide: CATALOGO_PARA_COMPRA, useClass: CatalogoDoRegistryParaCompra },
    { provide: ESTOQUE_PARA_COMPRA, useClass: EstoqueDoInventoryParaCompra },
  ],
  exports: [CATALOGO_PARA_COMPRA, ESTOQUE_PARA_COMPRA],
})
export class PontesDeCompraModule {}
