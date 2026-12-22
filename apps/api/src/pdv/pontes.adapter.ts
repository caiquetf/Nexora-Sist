import { DATABASE } from "@nexora/api-kit";
import { Global, Inject, Injectable, Module, NotFoundException } from "@nestjs/common";
import { withTenantTransaction, type Database } from "@nexora/core";
import { InventoryModule, MovimentosService, warehouses } from "@nexora/module-inventory";
import { partners, products, units } from "@nexora/module-registry";
import { SalesModule, VendasService, orders } from "@nexora/module-sales";
import {
  CATALOGO_DO_BALCAO,
  ESTOQUE_DO_BALCAO,
  VENDAS_DO_BALCAO,
  type CatalogoDoBalcao,
  type EstoqueDoBalcao,
  type FidelidadeNoBalcao,
  type OrcamentoParaOBalcao,
  type ResumoDoOrcamento,
  type PagamentoComDesconto,
  type PedidoDoBalcao,
  type ProdutoNoBalcao,
  type VendaDoBalcao,
  type VendasDoBalcao,
} from "@nexora/module-pos";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";

/**
 * As pontes do PDV com Cadastros e Vendas.
 *
 * Elas moram AQUI, e nao dentro de nenhum dos tres modulos, e essa e a regra
 * inteira: um modulo nunca importa outro (MODULE_SYSTEM.md 6). O PDV declara o
 * que precisa - `CatalogoDoBalcao` e `VendasDoBalcao` - e a APLICACAO, que e o
 * unico lugar cujo trabalho e saber quais pecas existem nesta instalacao, liga
 * as pontas.
 */
@Injectable()
export class CatalogoDoRegistryParaBalcao implements CatalogoDoBalcao {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async porCodigo(companyId: string, codigo: string): Promise<ProdutoNoBalcao | null> {
    const buscado = codigo.trim();
    if (!buscado) return null;

    return withTenantTransaction(this.db, companyId, async (tx) => {
      const linhas = await tx
        .select({
          id: products.id,
          sku: products.sku,
          barcode: products.barcode,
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
            // Correspondencia EXATA, no banco. Uma busca por prefixo com o
            // cliente na frente traria o produto errado para dentro do cupom, e
            // uma janela de resultados comparada aqui esconderia o item que
            // ficasse fora dela - que apareceria como "produto nao cadastrado"
            // para um produto que existe (CLAUDE.md, defeito 3).
            or(
              eq(products.barcode, buscado),
              // O SKU e digitado, e o teclado do balcao nao respeita caixa.
              sql`upper(${products.sku}) = upper(${buscado})`,
            ),
            // Produto removido nao entra em venda nova.
            isNull(products.deletedAt),
            // Desativado tambem nao: desativar e a forma de tirar um item de
            // linha sem apagar o historico dele.
            eq(products.isActive, true),
          ),
        )
        // Dois produtos podem compartilhar o mesmo GTIN - embalagens
        // diferentes, e o cadastro permite de proposito. Vender qualquer um dos
        // dois calado seria o erro pior; o balcao recebe "nenhum" e o operador
        // digita o SKU, que e unico.
        .limit(2);

      if (linhas.length !== 1) return null;
      const l = linhas[0]!;
      return {
        id: l.id,
        sku: l.sku,
        name: l.name,
        unitCode: l.unitCode,
        casasDaUnidade: l.decimals,
        salePrice: l.salePrice,
        teto:
          l.maxDiscountPercent !== null
            ? { tipo: "percent" as const, valor: l.maxDiscountPercent }
            : l.maxDiscountAmount !== null
              ? { tipo: "amount" as const, valor: l.maxDiscountAmount }
              : null,
      };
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
            eq(partners.isActive, true),
            isNull(partners.deletedAt),
          ),
        )
        .limit(1);

      // So quem e CLIENTE. Vender em nome de um cadastro que existe apenas como
      // fornecedor poe a venda na ficha de quem a empresa deve dinheiro, e o
      // erro so aparece na conciliacao.
      if (!linha || !linha.roles.includes("customer")) return null;
      return { id: linha.id, name: linha.name };
    });
  }
}

@Injectable()
export class EstoqueDoInventoryParaBalcao implements EstoqueDoBalcao {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly movimentos: MovimentosService,
  ) {}

  /** Pelo servico de movimentos, e nao por INSERT direto: o lote confere unidade e deposito. */
  async devolver(
    ator: { companyId: string; userId: string },
    devolucao: {
      readonly warehouseId: string;
      readonly exchangeId: string;
      readonly itens: readonly { readonly productId: string; readonly quantity: string }[];
    },
  ): Promise<void> {
    if (devolucao.itens.length === 0) return;
    await this.movimentos.registrarLote(
      ator,
      devolucao.itens.map((i) => ({
        warehouseId: devolucao.warehouseId,
        productId: i.productId,
        kind: "in" as const,
        quantity: i.quantity,
        notes: "Devolvido numa troca no caixa",
      })),
      { origin: "exchange", referenceId: devolucao.exchangeId },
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

@Injectable()
export class VendasDoModuloSalesParaBalcao implements VendasDoBalcao {
  constructor(
    private readonly vendas: VendasService,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  async venderNoBalcao(
    ator: { companyId: string; userId: string },
    venda: PedidoDoBalcao,
    pagamento?: PagamentoComDesconto,
    fidelidade?: FidelidadeNoBalcao,
  ): Promise<VendaDoBalcao> {
    const detalhe = await this.vendas.venderNoBalcao(
      ator,
      paraVendas(venda),
      opcoes(pagamento, fidelidade),
    );

    return {
      id: detalhe.id,
      // O numero de PEDIDO, e nao o de orcamento: e ele que o resto do sistema
      // usa para identificar o documento, e e ele que sai impresso no cupom.
      numero: detalhe.orderNumber ?? detalhe.quoteNumber ?? detalhe.id,
      total: detalhe.total,
      descontoDePagamento: detalhe.paymentDiscount,
      premio: detalhe.loyaltyDiscount,
    };
  }

  simularBalcao(
    ator: { companyId: string; userId: string },
    venda: PedidoDoBalcao,
    pagamento?: PagamentoComDesconto,
    fidelidade?: FidelidadeNoBalcao,
  ) {
    return this.vendas.simularBalcao(ator, paraVendas(venda), opcoes(pagamento, fidelidade));
  }

  async detalhe(ator: { companyId: string; userId: string }, saleId: string) {
    const venda = await this.vendas.detalhe(ator, saleId);
    return {
      numero: venda.orderNumber ?? venda.quoteNumber ?? venda.id,
      total: venda.total,
      items: venda.items.map((i) => ({
        description: i.description,
        unitCode: i.unitCode,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        total: i.total,
      })),
    };
  }

  /**
   * Leitura direta, e nao `listar` de Vendas: a lista de Vendas pagina e
   * filtra por outros criterios, e uma janela fixa aqui faria a venda 26 do
   * turno sumir do monitor (CLAUDE.md, defeito 3). Aqui a consulta e pelos ids
   * exatos que o turno tem.
   */
  async resumos(ator: { companyId: string; userId: string }, saleIds: readonly string[]) {
    const mapa = new Map<
      string,
      { numero: string; total: string; cliente: string; status: string }
    >();
    if (saleIds.length === 0) return mapa;
    const linhas = await withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        tx
          .select({
            id: orders.id,
            orderNumber: orders.orderNumber,
            quoteNumber: orders.quoteNumber,
            total: orders.total,
            status: orders.status,
            legalName: partners.legalName,
            tradeName: partners.tradeName,
          })
          .from(orders)
          .leftJoin(
            partners,
            and(eq(partners.companyId, orders.companyId), eq(partners.id, orders.customerId)),
          )
          .where(and(eq(orders.companyId, ator.companyId), inArray(orders.id, [...saleIds]))),
      ator.userId,
    );
    for (const l of linhas) {
      mapa.set(l.id, {
        numero: l.orderNumber ?? l.quoteNumber ?? l.id,
        total: l.total,
        cliente: l.tradeName || l.legalName || "(cliente removido)",
        status: l.status,
      });
    }
    return mapa;
  }

  async orcamentosAbertos(ator: {
    companyId: string;
    userId: string;
  }): Promise<{ itens: ResumoDoOrcamento[]; total: number }> {
    const pagina = await this.vendas.listar(ator, { status: "quote", pageSize: 50 });
    return {
      total: pagina.total,
      itens: pagina.items.map((v) => ({
        id: v.id,
        numero: v.quoteNumber ?? v.id,
        cliente: v.customerName,
        total: v.total,
        emitidoEm: v.issuedAt,
      })),
    };
  }

  async orcamento(
    ator: { companyId: string; userId: string },
    id: string,
  ): Promise<OrcamentoParaOBalcao | null> {
    const detalhe = await this.vendas.detalhe(ator, id).catch((erro: unknown) => {
      if (erro instanceof NotFoundException) return null;
      throw erro;
    });
    if (!detalhe) return null;
    // O SKU pelos ids EXATOS dos itens: e por ele que o caixa resolve o produto
    // com o preco de agora, como numa bipada.
    const ids = [...new Set(detalhe.items.map((i) => i.productId))];
    const skus = new Map<string, string>();
    if (ids.length > 0) {
      const linhas = await withTenantTransaction(
        this.db,
        ator.companyId,
        (tx) =>
          tx
            .select({ id: products.id, sku: products.sku })
            .from(products)
            .where(
              and(
                eq(products.companyId, ator.companyId),
                inArray(products.id, ids),
                isNull(products.deletedAt),
              ),
            ),
        ator.userId,
      );
      for (const l of linhas) skus.set(l.id, l.sku);
    }
    return {
      id: detalhe.id,
      numero: detalhe.quoteNumber ?? detalhe.id,
      status: detalhe.status,
      customerId: detalhe.customerId,
      cliente: detalhe.customerName,
      discount: detalhe.discount,
      itens: detalhe.items.map((i) => ({
        codigo: skus.get(i.productId) ?? null,
        description: i.description,
        quantity: i.quantity,
        discount: i.discount,
      })),
    };
  }

  async encerrarOrcamento(
    ator: { companyId: string; userId: string },
    id: string,
    numeroDaVenda: string,
  ): Promise<void> {
    await this.vendas.mudarEstado(
      ator,
      id,
      "cancelled",
      `Convertido na venda ${numeroDaVenda}, no caixa.`,
    );
  }
}

/**
 * Global porque o PDV injeta os tokens sem importar este modulo.
 *
 * Se uma ponte nao estiver registrada, a injecao falha na PARTIDA, e nao na
 * primeira requisicao - que e onde se quer descobrir que faltou ligar um fio.
 */
@Global()
@Module({
  // O `VendasService` vem do modulo de Vendas: e ele que sabe emitir o
  // documento, baixar o estoque e gerar o titulo. Reimplementar a venda aqui
  // criaria um segundo caminho para vender - e o sistema inteiro existe para
  // que exista um so.
  imports: [SalesModule, InventoryModule],
  providers: [
    { provide: CATALOGO_DO_BALCAO, useClass: CatalogoDoRegistryParaBalcao },
    { provide: ESTOQUE_DO_BALCAO, useClass: EstoqueDoInventoryParaBalcao },
    { provide: VENDAS_DO_BALCAO, useClass: VendasDoModuloSalesParaBalcao },
  ],
  exports: [CATALOGO_DO_BALCAO, ESTOQUE_DO_BALCAO, VENDAS_DO_BALCAO],
})
export class PontesDoBalcaoModule {}

function opcoes(pagamento?: PagamentoComDesconto, fidelidade?: FidelidadeNoBalcao) {
  return {
    ...(pagamento ? { pagamento } : {}),
    ...(fidelidade ? { fidelidade } : {}),
  };
}

function paraVendas(venda: PedidoDoBalcao) {
  return {
    branchId: venda.branchId,
    customerId: venda.customerId,
    warehouseId: venda.warehouseId,
    discount: venda.discount ?? "0",
    items: venda.items.map((i) => ({
      productId: i.productId,
      quantity: i.quantity,
      unitPrice: i.unitPrice ?? null,
      discount: i.discount ?? null,
    })),
  };
}
