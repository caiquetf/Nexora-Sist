import { DATABASE } from "@nexora/api-kit";
import { Global, Inject, Injectable, Module } from "@nestjs/common";
import { withTenantTransaction, type Database } from "@nexora/core";
import {
  CATALOGO_DE_PRODUTOS,
  type CatalogoDeProdutos,
  type ProdutoDoCatalogo,
  type ProdutoParaExibir,
} from "@nexora/module-inventory";
import { products, units } from "@nexora/module-registry";
import { and, eq, inArray, isNull } from "drizzle-orm";

/**
 * A ponte entre Estoque e Cadastros.
 *
 * Ela mora AQUI, e nao dentro de nenhum dos dois modulos, e essa e a regra
 * inteira: um modulo nunca importa outro (MODULE_SYSTEM.md 6). O Estoque
 * declara o que precisa saber - `CatalogoDeProdutos`, em
 * `modules/inventory/src/application/ports.ts` - e a APLICACAO, que e o unico
 * lugar cujo trabalho e saber quais pecas existem nesta instalacao, liga as
 * duas pontas.
 *
 * Consequencia pratica: o Estoque compila, testa e roda com um dublê no lugar
 * do Cadastros, e o dia em que o catalogo vier de outro modulo - ou de um
 * sistema externo - troca-se este arquivo, e mais nada.
 */
@Injectable()
export class CatalogoDoRegistry implements CatalogoDeProdutos {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async produto(companyId: string, productId: string): Promise<ProdutoDoCatalogo | null> {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [linha] = await tx
        .select({ id: products.id, decimals: units.decimals })
        .from(products)
        .innerJoin(units, eq(units.id, products.unitId))
        .where(
          and(
            eq(products.companyId, companyId),
            eq(products.id, productId),
            // Produto removido nao recebe movimento: o saldo dele ficaria
            // pendurado num cadastro que sumiu da tela.
            isNull(products.deletedAt),
          ),
        )
        .limit(1);

      return linha ? { id: linha.id, casasDaUnidade: linha.decimals } : null;
    });
  }

  async produtos(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoDoCatalogo>> {
    if (productIds.length === 0) return new Map();

    return withTenantTransaction(this.db, companyId, async (tx) => {
      const linhas = await tx
        .select({ id: products.id, decimals: units.decimals })
        .from(products)
        .innerJoin(units, eq(units.id, products.unitId))
        .where(
          and(
            eq(products.companyId, companyId),
            inArray(products.id, [...new Set(productIds)]),
            isNull(products.deletedAt),
          ),
        );

      return new Map(linhas.map((l) => [l.id, { id: l.id, casasDaUnidade: l.decimals }]));
    });
  }

  async paraExibir(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoParaExibir>> {
    if (productIds.length === 0) return new Map();

    return withTenantTransaction(this.db, companyId, async (tx) => {
      const linhas = await tx
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          unitCode: units.code,
        })
        .from(products)
        .innerJoin(units, eq(units.id, products.unitId))
        .where(
          and(
            eq(products.companyId, companyId),
            // Uma consulta so para a lista inteira: uma por linha seriam
            // duzentas idas ao banco numa tela de duzentas linhas.
            inArray(products.id, [...new Set(productIds)]),
          ),
        );

      return new Map(linhas.map((l) => [l.id, l]));
    });
  }
}

/**
 * Global porque o Estoque injeta o token sem importar este modulo.
 *
 * Se a ponte nao estiver registrada, a injecao falha na PARTIDA, e nao na
 * primeira requisicao - que e onde se quer descobrir que faltou ligar um fio.
 */
@Global()
@Module({
  providers: [{ provide: CATALOGO_DE_PRODUTOS, useClass: CatalogoDoRegistry }],
  exports: [CATALOGO_DE_PRODUTOS],
})
export class CatalogoModule {}
