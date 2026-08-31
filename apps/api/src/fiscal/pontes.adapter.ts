import { DATABASE } from "@nexora/api-kit";
import { Global, Inject, Injectable, Module } from "@nestjs/common";
import { withTenantTransaction, type Database } from "@nexora/core";
import { partners, partnerAddresses, products, units } from "@nexora/module-registry";
import { orderItems, orders } from "@nexora/module-sales";
import {
  CATALOGO_PARA_FISCAL,
  EMISSOR_FISCAL,
  PARCEIROS_PARA_FISCAL,
  VENDAS_PARA_FISCAL,
  type CatalogoParaFiscal,
  type DestinatarioParaNota,
  type ParceirosParaFiscal,
  type ProdutoParaNota,
  type VendaParaEmitir,
  type VendasParaFiscal,
} from "@nexora/module-fiscal";
import { and, eq, inArray } from "drizzle-orm";
import { SidecarFiscalAdapter } from "./sidecar.adapter";

/**
 * As pontes do Fiscal com Vendas e Cadastros.
 *
 * Moram AQUI, e nao dentro de nenhum dos tres: um modulo nunca importa outro
 * (MODULE_SYSTEM.md 6). O Fiscal declara o que precisa; a aplicacao liga.
 */
@Injectable()
export class VendasDoModuloSalesParaFiscal implements VendasParaFiscal {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async vendaEmitivel(companyId: string, saleId: string): Promise<VendaParaEmitir | null> {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [venda] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, saleId), eq(orders.companyId, companyId)))
        .limit(1);

      // So a venda CONCLUIDA vira nota. Emitir de um orcamento produziria uma
      // nota de algo que o cliente ainda nao comprou - e nota nao se desfaz,
      // ela se cancela, com justificativa e dentro do prazo.
      if (!venda || venda.status !== "fulfilled") return null;

      const itens = await tx
        .select()
        .from(orderItems)
        .where(and(eq(orderItems.companyId, companyId), eq(orderItems.orderId, saleId)));

      return {
        id: venda.id,
        branchId: venda.branchId,
        customerId: venda.customerId,
        numero: venda.orderNumber,
        emitidaEm: venda.issuedAt,
        itemsTotal: venda.itemsTotal,
        desconto: venda.discount,
        frete: venda.freight,
        total: venda.total,
        itens: itens.map((i) => ({
          productId: i.productId,
          descricao: i.description,
          unidade: i.unitCode,
          quantidade: i.quantity,
          valorUnitario: i.unitPrice,
          desconto: i.discount,
          total: i.total,
        })),
      };
    });
  }
}

@Injectable()
export class CatalogoDoRegistryParaFiscal implements CatalogoParaFiscal {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Em LOTE: uma consulta para a nota inteira.
   *
   * Perguntar um produto por vez abriria uma transacao por item - e uma nota de
   * cinquenta linhas pegaria cinquenta conexoes do pool em sequencia. E o mesmo
   * conserto que o catalogo de Compras ja tinha.
   */
  async produtos(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoParaNota>> {
    if (productIds.length === 0) return new Map();

    return withTenantTransaction(this.db, companyId, async (tx) => {
      const linhas = await tx
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          ncm: products.ncm,
          cest: products.cest,
          origem: products.taxOrigin,
          barcode: products.barcode,
          unitCode: units.code,
        })
        .from(products)
        .innerJoin(units, eq(units.id, products.unitId))
        .where(and(eq(products.companyId, companyId), inArray(products.id, [...productIds])));

      return new Map(linhas.map((l) => [l.id, l]));
    });
  }
}

@Injectable()
export class ParceirosDoRegistryParaFiscal implements ParceirosParaFiscal {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async destinatario(companyId: string, partnerId: string): Promise<DestinatarioParaNota | null> {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [parceiro] = await tx
        .select()
        .from(partners)
        .where(and(eq(partners.id, partnerId), eq(partners.companyId, companyId)))
        .limit(1);
      if (!parceiro) return null;

      // O endereco PADRAO. Um destinatario sem endereco nao impede a emissao
      // aqui - quem recusa e a SEFAZ, com a frase dela, e recusar antes
      // bloquearia a NFC-e de consumidor nao identificado, que e legitima.
      const [endereco] = await tx
        .select()
        .from(partnerAddresses)
        .where(
          and(
            eq(partnerAddresses.companyId, companyId),
            eq(partnerAddresses.partnerId, partnerId),
            eq(partnerAddresses.isDefault, true),
          ),
        )
        .limit(1);

      const indicador =
        parceiro.icmsTaxpayer === "contributor"
          ? ("contribuinte" as const)
          : parceiro.icmsTaxpayer === "exempt"
            ? ("isento" as const)
            : ("nao_contribuinte" as const);

      return {
        id: parceiro.id,
        nome: parceiro.legalName,
        documento: parceiro.document,
        inscricaoEstadual: parceiro.stateRegistration,
        indicadorDeIe: indicador,
        logradouro: endereco?.street ?? null,
        numero: endereco?.number ?? null,
        bairro: endereco?.district ?? null,
        codigoMunicipio: null,
        municipio: endereco?.city ?? null,
        uf: endereco?.state ?? null,
        cep: endereco?.zipCode ?? null,
      };
    });
  }
}

/**
 * Global porque o Fiscal injeta os tokens sem importar este modulo.
 *
 * Se uma ponte nao estiver registrada, a injecao falha na PARTIDA - que e onde
 * se quer descobrir que faltou ligar um fio, e nao na primeira nota.
 */
@Global()
@Module({
  providers: [
    { provide: VENDAS_PARA_FISCAL, useClass: VendasDoModuloSalesParaFiscal },
    { provide: CATALOGO_PARA_FISCAL, useClass: CatalogoDoRegistryParaFiscal },
    { provide: PARCEIROS_PARA_FISCAL, useClass: ParceirosDoRegistryParaFiscal },
    { provide: EMISSOR_FISCAL, useClass: SidecarFiscalAdapter },
  ],
  exports: [VENDAS_PARA_FISCAL, CATALOGO_PARA_FISCAL, PARCEIROS_PARA_FISCAL, EMISSOR_FISCAL],
})
export class PontesDoFiscalModule {}
