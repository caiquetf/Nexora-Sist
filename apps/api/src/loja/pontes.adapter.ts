import { DATABASE } from "@nexora/api-kit";
import { Global, Inject, Injectable, Module } from "@nestjs/common";
import { withTenantTransaction, type Database } from "@nexora/core";
import { balances, warehouses } from "@nexora/module-inventory";
import { partners, products, units } from "@nexora/module-registry";
import { SalesModule, VendasService } from "@nexora/module-sales";
import {
  CANAL_DE_VENDA,
  CATALOGO_DA_LOJA,
  ESTOQUE_DA_LOJA,
  VENDAS_DA_LOJA,
  type CanalDeVenda,
  type CatalogoDaLoja,
  type EstoqueDaLoja,
  type ItemParaVenda,
  type ProdutoNaVitrine,
  type ResultadoDoCanal,
  type VendaCriada,
  type VendasDaLoja,
} from "@nexora/module-ecommerce";
import { and, eq, inArray, isNull } from "drizzle-orm";

/**
 * As pontes da Loja com Cadastros, Estoque e Vendas.
 *
 * Moram AQUI, e nao dentro de nenhum dos quatro modulos: um modulo nunca
 * importa outro (MODULE_SYSTEM.md 6). A loja declara o que precisa; a
 * aplicacao, unico lugar cujo trabalho e saber quais pecas existem nesta
 * instalacao, liga as pontas.
 */
@Injectable()
export class CatalogoDoRegistryParaLoja implements CatalogoDaLoja {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async produtos(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoNaVitrine>> {
    if (productIds.length === 0) return new Map();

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
          isActive: products.isActive,
          deletedAt: products.deletedAt,
        })
        .from(products)
        .innerJoin(units, eq(units.id, products.unitId))
        .where(
          and(
            eq(products.companyId, companyId),
            // EM LOTE, por id: a vitrine monta cinquenta itens numa consulta.
            inArray(products.id, [...productIds]),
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
            salePrice: l.salePrice,
            barcode: l.barcode,
            // Desativado ENTRA no mapa, com a marca. A loja precisa distinguir
            // "nao existe" de "existe e esta fora de linha": o primeiro e erro
            // de dado, e o segundo tira o item da vitrine sem alarme.
            isActive: l.isActive,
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
            eq(partners.isActive, true),
            isNull(partners.deletedAt),
          ),
        )
        .limit(1);

      // So quem e CLIENTE. Faturar em nome de um cadastro que existe apenas
      // como fornecedor poe a venda na ficha de quem a empresa deve dinheiro.
      if (!linha || !linha.roles.includes("customer")) return null;
      return { id: linha.id, name: linha.name };
    });
  }
}

@Injectable()
export class EstoqueDoInventoryParaLoja implements EstoqueDaLoja {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async saldos(
    companyId: string,
    warehouseId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (productIds.length === 0) return new Map();

    return withTenantTransaction(this.db, companyId, async (tx) => {
      const linhas = await tx
        .select({ productId: balances.productId, quantity: balances.quantity })
        .from(balances)
        .where(
          and(
            eq(balances.companyId, companyId),
            eq(balances.warehouseId, warehouseId),
            inArray(balances.productId, [...productIds]),
          ),
        );
      // Produto sem linha de saldo nao entra no mapa: a ausencia significa
      // zero, e nao erro. Um produto recem-cadastrado nunca teve movimento.
      return new Map(linhas.map((l) => [l.productId, l.quantity]));
    });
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
export class VendasDoModuloSalesParaLoja implements VendasDaLoja {
  constructor(private readonly vendas: VendasService) {}

  async venderDaLoja(
    ator: { companyId: string; userId: string },
    venda: {
      branchId: string;
      customerId: string;
      warehouseId: string;
      freight: string;
      discount: string;
      notes: string | null;
      items: readonly ItemParaVenda[];
    },
  ): Promise<VendaCriada> {
    // `venderNoBalcao` cria o documento JA CONCLUIDO - com estoque baixado e
    // titulo emitido -, que e exatamente o que um pedido de loja aceito precisa.
    // O nome vem do PDV, que foi o primeiro a precisar disso; o comportamento e
    // o mesmo, e duplicar o metodo com outro nome criaria dois caminhos para
    // concluir uma venda, que e o que este sistema existe para evitar.
    //
    // `descontoJaCombinado`: o preco e o desconto vieram do canal, ja pagos pelo
    // cliente. Quem aceita o pedido nao esta concedendo desconto, e conferir o
    // limite DELE recusaria um pedido que a loja ja vendeu.
    const detalhe = await this.vendas.venderNoBalcao(
      ator,
      {
        branchId: venda.branchId,
        customerId: venda.customerId,
        warehouseId: venda.warehouseId,
        discount: venda.discount,
        notes: venda.notes,
        items: venda.items.map((i) => ({
          productId: i.productId,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          discount: i.discount,
        })),
      },
      { descontoJaCombinado: true },
    );

    return {
      id: detalhe.id,
      numero: detalhe.orderNumber ?? detalhe.quoteNumber ?? detalhe.id,
      total: detalhe.total,
    };
  }

  async reservados(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const mapa = new Map<string, string>();
    for (const productId of productIds) {
      // `reservado` de Vendas ja resolve por produto, no SQL. A loja NAO
      // recalcula a conta: reimplementa-la aqui daria dois numeros para a mesma
      // pergunta, e eles divergiriam no dia em que Vendas ganhasse um estado
      // novo que reserva.
      mapa.set(productId, await this.vendas.reservado({ companyId, userId: SISTEMA }, productId));
    }
    return mapa;
  }
}

/**
 * O usuario que a loja usa para LER de Vendas.
 *
 * A leitura de reservado nao muda estado e nao tem ator humano: quem pergunta e
 * a vitrine, que atende um desconhecido. Um id fixo e reconhecivel deixa claro
 * na auditoria que a leitura foi da maquina, e nao de alguem.
 */
const SISTEMA = "00000000-0000-0000-0000-000000000000";

/**
 * O adaptador do canal externo, AINDA NAO IMPLEMENTADO.
 *
 * Todo metodo devolve `indeterminado`, que e a resposta honesta: nao ha
 * marketplace do outro lado. Devolver `recusado` seria mentira - o canal nao
 * recusou nada, ele nao existe -, e lancar convidaria ao retry, que e
 * exatamente o que nao pode acontecer numa integracao de anuncio.
 *
 * O contrato esta fechado; cada praca ganha o proprio adaptador, um por vez.
 */
@Injectable()
export class CanalNaoConfigurado implements CanalDeVenda {
  private readonly semCanal: ResultadoDoCanal<never> = {
    tipo: "indeterminado",
    motivo:
      "Nenhum adaptador de marketplace está configurado nesta instalação. " +
      "A loja própria funciona pela vitrine; a integração com praças externas ainda não existe.",
  };

  async publicar(): Promise<ResultadoDoCanal<never>> {
    return this.semCanal;
  }
  async sincronizarEstoque(): Promise<ResultadoDoCanal<never>> {
    return this.semCanal;
  }
  async despublicar(): Promise<ResultadoDoCanal<never>> {
    return this.semCanal;
  }
  async pedidosDesde(): Promise<ResultadoDoCanal<never>> {
    return this.semCanal;
  }
}

/**
 * Global porque a Loja injeta os tokens sem importar este modulo.
 *
 * Se uma ponte nao estiver registrada, a injecao falha na PARTIDA, e nao na
 * primeira requisicao - que e onde se quer descobrir que faltou ligar um fio.
 */
@Global()
@Module({
  imports: [SalesModule],
  providers: [
    { provide: CATALOGO_DA_LOJA, useClass: CatalogoDoRegistryParaLoja },
    { provide: ESTOQUE_DA_LOJA, useClass: EstoqueDoInventoryParaLoja },
    { provide: VENDAS_DA_LOJA, useClass: VendasDoModuloSalesParaLoja },
    { provide: CANAL_DE_VENDA, useClass: CanalNaoConfigurado },
  ],
  exports: [CATALOGO_DA_LOJA, ESTOQUE_DA_LOJA, VENDAS_DA_LOJA, CANAL_DE_VENDA],
})
export class PontesDaLojaModule {}
