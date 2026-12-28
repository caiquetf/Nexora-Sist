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
import { and, asc, count, eq, isNull, sql, type SQL } from "drizzle-orm";
import { limiteSuperior, palavrasDaBusca, textoDeBusca } from "../domain/busca.js";
import { MAIOR_NUMERO_DA_LOJA, codigoDeBarrasDaLoja, normalizarGtin } from "../domain/gtin.js";
import type {
  CreateProductInput,
  ListProductsQuery,
  UpdateProductInput,
} from "../api/products.dto.js";
import {
  attributeValues,
  attributes,
  categories,
  productAttributes,
  productUnits,
  products,
  units,
} from "../schema/products.js";
import { AttributesService } from "./attributes.service.js";
import { motivoDoBanco, violouUnicidade } from "./erros.js";
import type { Ator } from "./partners.service.js";

/**
 * Produtos.
 *
 * O criterio de saida da fase mora aqui: 200 mil produtos, listagem com filtro
 * em menos de 300 ms. Duas decisoes vem disso.
 *
 * 1. **A busca e por indice, nao por varredura.** `search_text` guarda o texto
 *    ja normalizado - minusculas, sem acento - e o indice GIN sobre
 *    `to_tsvector('simple', ...)` responde por prefixo de palavra. Um
 *    `ILIKE '%termo%'` sobre 200 mil linhas varre a tabela inteira a cada tecla.
 * 2. **A contagem vem da MESMA transacao e do MESMO filtro.** Contar fora dela
 *    devolveria um total que nao corresponde a lista quando alguem cadastra no
 *    meio, e a paginacao passaria a pular ou repetir registro sem nenhum sinal.
 */

type LinhaDeProduto = typeof products.$inferSelect;

export interface ProdutoResumo {
  readonly id: string;
  readonly sku: string;
  readonly barcode: string | null;
  readonly name: string;
  readonly kind: string;
  readonly categoryId: string | null;
  readonly categoryName: string | null;
  readonly unitCode: string;
  readonly salePrice: string | null;
  readonly isActive: boolean;
  readonly variantOf: string | null;
}

export interface AtributoDoProduto {
  readonly attributeId: string;
  readonly attributeName: string;
  readonly valueId: string;
  readonly value: string;
}

/** Um produto da mesma familia de variacoes, para a ficha listar os irmaos. */
export interface Variacao {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly salePrice: string | null;
  readonly isActive: boolean;
  readonly isMain: boolean;
}

export interface ProdutoDetalhe extends ProdutoResumo {
  readonly description: string | null;
  readonly unitId: string;
  readonly labelName: string | null;
  readonly labelModel: "produto" | "roupa";
  readonly purchasePrice: string | null;
  readonly costExtraPercent: string | null;
  readonly costPrice: string | null;
  readonly maxDiscountPercent: string | null;
  readonly maxDiscountAmount: string | null;
  readonly netWeight: string | null;
  readonly grossWeight: string | null;
  readonly width: string | null;
  readonly height: string | null;
  readonly depthCm: string | null;
  readonly ncm: string | null;
  readonly cest: string | null;
  readonly taxOrigin: string | null;
  readonly units: readonly { unitId: string; factor: string; barcode: string | null }[];
  readonly attributes: readonly AtributoDoProduto[];
  /** A familia inteira, principal incluido; vazia quando o produto nao tem variacao. */
  readonly variants: readonly Variacao[];
}

export interface PaginaDeProdutos {
  readonly items: readonly ProdutoResumo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

@Injectable()
export class ProductsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly atributos: AttributesService,
  ) {}

  async list(ator: Ator, consulta: ListProductsQuery): Promise<PaginaDeProdutos> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const filtro = await this.filtro(tx, consulta);

        const [total] = await tx
          .select({ total: count() })
          .from(products)
          .where(and(eq(products.companyId, ator.companyId), filtro));

        // `LEFT JOIN` na categoria e na unidade: a tela mostra os dois, e uma
        // consulta por linha (o classico N+1) transformaria 25 linhas em 51
        // idas ao banco - o que estoura os 300 ms sozinho.
        const linhas = await tx
          .select({
            produto: products,
            categoria: categories.name,
            unidade: units.code,
          })
          .from(products)
          .leftJoin(categories, eq(categories.id, products.categoryId))
          .leftJoin(units, eq(units.id, products.unitId))
          .where(and(eq(products.companyId, ator.companyId), filtro))
          .orderBy(asc(sql`lower(${products.name})`), asc(products.id))
          .limit(consulta.pageSize)
          .offset((consulta.page - 1) * consulta.pageSize);

        return {
          items: linhas.map((l) => this.resumo(l.produto, l.categoria, l.unidade ?? "")),
          page: consulta.page,
          pageSize: consulta.pageSize,
          total: total?.total ?? 0,
        };
      },
      ator.userId,
    );
  }

  async get(ator: Ator, id: string): Promise<ProdutoDetalhe> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [linha] = await tx
          .select({ produto: products, categoria: categories.name, unidade: units.code })
          .from(products)
          .leftJoin(categories, eq(categories.id, products.categoryId))
          .leftJoin(units, eq(units.id, products.unitId))
          .where(and(eq(products.companyId, ator.companyId), eq(products.id, id)))
          .limit(1);

        if (!linha || linha.produto.deletedAt) {
          throw new NotFoundException("Produto não encontrado nesta empresa.");
        }

        const alternativas = await tx
          .select()
          .from(productUnits)
          .where(and(eq(productUnits.companyId, ator.companyId), eq(productUnits.productId, id)));

        const p = linha.produto;
        const seus = await tx
          .select({
            attributeId: attributes.id,
            attributeName: attributes.name,
            valueId: attributeValues.id,
            value: attributeValues.value,
          })
          .from(productAttributes)
          .innerJoin(attributes, eq(attributes.id, productAttributes.attributeId))
          .innerJoin(attributeValues, eq(attributeValues.id, productAttributes.valueId))
          .where(
            and(
              eq(productAttributes.companyId, ator.companyId),
              eq(productAttributes.productId, id),
            ),
          )
          .orderBy(asc(attributes.position), asc(sql`lower(${attributes.name})`));

        // A familia: o principal e todas as variacoes dele. Partindo de uma
        // variacao, sobe UM nivel - o banco garante que nao ha outro.
        const principal = p.variantOf ?? p.id;
        const familia = await tx
          .select({
            id: products.id,
            sku: products.sku,
            name: products.name,
            salePrice: products.salePrice,
            isActive: products.isActive,
            variantOf: products.variantOf,
          })
          .from(products)
          .where(
            and(
              eq(products.companyId, ator.companyId),
              isNull(products.deletedAt),
              sql`(${products.id} = ${principal} OR ${products.variantOf} = ${principal})`,
            ),
          )
          .orderBy(asc(sql`lower(${products.name})`), asc(products.id));

        return {
          ...this.resumo(p, linha.categoria, linha.unidade ?? ""),
          description: p.description,
          unitId: p.unitId,
          labelName: p.labelName,
          labelModel: p.labelModel === "roupa" ? "roupa" : "produto",
          purchasePrice: p.purchasePrice,
          costExtraPercent: p.costExtraPercent,
          costPrice: p.costPrice,
          maxDiscountPercent: p.maxDiscountPercent,
          maxDiscountAmount: p.maxDiscountAmount,
          netWeight: p.netWeight,
          grossWeight: p.grossWeight,
          width: p.width,
          height: p.height,
          depthCm: p.depthCm,
          ncm: p.ncm,
          cest: p.cest,
          taxOrigin: p.taxOrigin,
          units: alternativas.map((u) => ({
            unitId: u.unitId,
            factor: u.factor,
            barcode: u.barcode,
          })),
          attributes: seus,
          variants:
            familia.length > 1
              ? familia.map((f) => ({
                  id: f.id,
                  sku: f.sku,
                  name: f.name,
                  salePrice: f.salePrice,
                  isActive: f.isActive,
                  isMain: f.variantOf === null,
                }))
              : [],
        };
      },
      ator.userId,
    );
  }

  async create(ator: Ator, entrada: CreateProductInput): Promise<ProdutoDetalhe> {
    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await this.exigirReferencias(escopo, entrada.unitId, entrada.categoryId, entrada.units);
        await this.exigirPrincipal(escopo, entrada.variantOf, null);

        const { sku, barcode } = await this.codigosDoNovo(tx, ator.companyId, entrada);
        const [criado] = await escopo
          .insertInto(products, {
            ...this.camposDoProduto({ ...entrada, sku, barcode }, barcode),
            sku,
            name: entrada.name,
            unitId: entrada.unitId,
            searchText: textoDeBusca([entrada.name, sku, barcode]),
            createdBy: ator.userId,
          })
          .returning({ id: products.id });

        await this.gravarUnidades(escopo, criado!.id, entrada.units, ator);
        await this.gravarAtributos(tx, criado!.id, entrada.attributes, ator);

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.product.create",
          entityType: "registry_product",
          entityId: criado!.id,
          after: { sku, barcode, name: entrada.name },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
        return criado!.id;
      },
      ator.userId,
    ).catch(traduzirErro);

    return this.get(ator, id);
  }

  async update(ator: Ator, id: string, entrada: UpdateProductInput): Promise<ProdutoDetalhe> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [antes] = await escopo.selectFrom(products, eq(products.id, id)).limit(1);
        if (!antes || (antes as LinhaDeProduto).deletedAt) {
          throw new NotFoundException("Produto não encontrado nesta empresa.");
        }
        const atual = antes as LinhaDeProduto;

        await this.exigirReferencias(escopo, entrada.unitId, entrada.categoryId, entrada.units);
        await this.exigirPrincipal(escopo, entrada.variantOf, id);

        const barcode =
          entrada.barcode === undefined
            ? atual.barcode
            : entrada.barcode
              ? normalizarGtin(entrada.barcode)
              : null;
        const nome = entrada.name ?? atual.name;
        const sku = entrada.sku ?? atual.sku;

        await escopo.update(
          products,
          {
            ...this.camposDoProduto(entrada, barcode),
            ...(entrada.sku !== undefined ? { sku } : {}),
            ...(entrada.name !== undefined ? { name: nome } : {}),
            ...(entrada.unitId !== undefined ? { unitId: entrada.unitId } : {}),
            // Refeito a cada gravacao: um nome corrigido que nao atualizasse o
            // texto de busca deixaria o produto encontravel apenas pelo nome
            // ANTIGO - e ninguem descobre isso ate procurar.
            searchText: textoDeBusca([nome, sku, barcode]),
          },
          eq(products.id, id),
        );

        if (entrada.units !== undefined) {
          await tx
            .delete(productUnits)
            .where(and(eq(productUnits.companyId, ator.companyId), eq(productUnits.productId, id)));
          await this.gravarUnidades(escopo, id, entrada.units, ator);
        }

        if (entrada.attributes !== undefined) {
          await tx
            .delete(productAttributes)
            .where(
              and(
                eq(productAttributes.companyId, ator.companyId),
                eq(productAttributes.productId, id),
              ),
            );
          await this.gravarAtributos(tx, id, entrada.attributes, ator);
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.product.update",
          entityType: "registry_product",
          entityId: id,
          before: { sku: atual.sku, name: atual.name, salePrice: atual.salePrice },
          after: { sku, name: nome, salePrice: entrada.salePrice ?? atual.salePrice },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    ).catch(traduzirErro);

    return this.get(ator, id);
  }

  /** Remocao LOGICA: toda venda e nota que apontam para o produto continuam. */
  async remove(ator: Ator, id: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [antes] = await escopo.selectFrom(products, eq(products.id, id)).limit(1);
        if (!antes || (antes as LinhaDeProduto).deletedAt) {
          throw new NotFoundException("Produto não encontrado nesta empresa.");
        }

        await escopo.update(
          products,
          { deletedAt: new Date(), isActive: false },
          eq(products.id, id),
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.product.delete",
          entityType: "registry_product",
          entityId: id,
          before: { sku: (antes as LinhaDeProduto).sku },
        });
      },
      ator.userId,
    );
  }

  /**
   * O filtro da listagem.
   *
   * A categoria filtra a SUBARVORE: quem escolhe "Bebidas" quer o refrigerante
   * que esta em Bebidas > Nao alcoolicas > Refrigerantes. Filtrar so pela
   * categoria exata devolveria uma lista vazia para toda categoria que tem
   * filhas - e o operador concluiria que nao ha produto nenhum.
   */
  private async filtro(
    tx: Parameters<Parameters<typeof withTenantTransaction>[2]>[0],
    consulta: ListProductsQuery,
  ): Promise<SQL> {
    const condicoes: SQL[] = [isNull(products.deletedAt)];
    if (!consulta.includeInactive) condicoes.push(eq(products.isActive, true));
    if (consulta.kind) condicoes.push(eq(products.kind, consulta.kind));

    // Igualdade sobre o indice do vinculo: consulta exata no banco, e nao a
    // pagina filtrada em JavaScript (CLAUDE.md, defeito 3).
    if (consulta.attributeValueId) {
      condicoes.push(sql`${products.id} IN (
        SELECT pa.product_id FROM registry_product_attributes pa
         WHERE pa.value_id = ${consulta.attributeValueId}
      )`);
    }

    if (consulta.categoryId) {
      const { rows } = await tx.execute<{ path: string }>(
        sql`SELECT path FROM registry_categories WHERE id = ${consulta.categoryId}`,
      );
      const caminho = rows[0]?.path;
      // Categoria inexistente (ou de outra empresa, que a RLS ja escondeu) nao
      // pode devolver a lista INTEIRA: filtra para nada.
      condicoes.push(
        caminho
          ? sql`${products.categoryId} IN (
              SELECT id FROM registry_categories WHERE path LIKE ${`${caminho}%`}
            )`
          : sql`false`,
      );
    }

    // Codigo exato: igualdade sobre colunas indexadas, e nao busca por texto.
    // `=` e leakproof, entao a Row Level Security nao obriga a varrer a empresa
    // inteira antes de filtrar - ao contrario de `LIKE` e `@@` (ver 0003).
    if (consulta.code) {
      const codigo = consulta.code.trim();
      condicoes.push(
        sql`(${products.sku} = ${codigo}
             OR ${products.sku} = ${codigo.toUpperCase()}
             OR ${products.barcode} = ${codigo})`,
      );
    }

    // A busca e um INTERVALO sobre a tabela de termos, e nao um `@@` nem um
    // `LIKE` sobre o texto. A razao esta em `migrations/0003`: sob Row Level
    // Security o PostgreSQL so aplica operador `leakproof` antes da clausula da
    // policy, e nem `@@` nem `LIKE` sao - com eles, a busca varre todas as
    // linhas da empresa antes de filtrar. Medido com 200 mil produtos: ~700 ms
    // com indice de texto, ~126 ms assim.
    //
    // Uma condicao por palavra: quem digita "acucar cristal" quer o que tem as
    // DUAS, em qualquer ordem e em qualquer posicao do nome.
    for (const palavra of palavrasDaBusca(consulta.q ?? "")) {
      condicoes.push(sql`${products.id} IN (
        SELECT t.product_id FROM registry_product_terms t
        WHERE t.term >= ${palavra} AND t.term < ${limiteSuperior(palavra)}
      )`);
    }

    return and(...condicoes)!;
  }

  /**
   * O SKU e o codigo de barras do produto novo - os que vieram, ou gerados.
   *
   * Vazio e gerado a partir do PROXIMO numero da loja: o maior ja usado em
   * qualquer codigo da loja (de barras, de unidade alternativa ou SKU so de
   * digitos, como os que vem do Venda Plus), mais um. Contar os tres e o que
   * impede o primeiro produto novo depois da importacao de nascer com o numero
   * de um importado. Os excluidos contam tambem: a etiqueta dele pode seguir
   * colada em algum lugar, e reaproveitar o numero biparia o produto errado.
   *
   * A trava e por empresa e dura a transacao: dois cadastros ao mesmo tempo
   * leriam o mesmo maior e gerariam o mesmo numero.
   */
  private async codigosDoNovo(
    tx: Executor,
    companyId: string,
    entrada: CreateProductInput,
  ): Promise<{ sku: string; barcode: string | null }> {
    const informado = entrada.barcode ? normalizarGtin(entrada.barcode) : null;
    if (entrada.sku && informado) return { sku: entrada.sku, barcode: informado };

    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('registry.numero_do_produto'), hashtext(${companyId}))`,
    );
    const { rows } = await tx.execute<{ maior: string | null }>(sql`
      SELECT max(n)::text AS maior FROM (
        SELECT substr(barcode, 2, 11)::bigint AS n FROM registry_products
         WHERE company_id = ${companyId} AND barcode ~ '^1[0-9]{12}$'
        UNION ALL
        SELECT substr(barcode, 2, 11)::bigint FROM registry_product_units
         WHERE company_id = ${companyId} AND barcode ~ '^1[0-9]{12}$'
        UNION ALL
        SELECT sku::bigint FROM registry_products
         WHERE company_id = ${companyId} AND sku ~ '^[0-9]{1,11}$'
      ) AS usados
    `);
    const numero = Number(rows[0]?.maior ?? "0") + 1;
    if (!Number.isSafeInteger(numero) || numero > MAIOR_NUMERO_DA_LOJA) {
      throw new ConflictException("A numeração automática de produtos chegou ao fim.");
    }
    return {
      // Dez digitos, como o codigo interno do Venda Plus: o importado e o novo
      // ficam no mesmo formato, e a ordem alfabetica do SKU e a numerica.
      sku: entrada.sku ?? String(numero).padStart(10, "0"),
      barcode: informado ?? codigoDeBarrasDaLoja(numero),
    };
  }

  private camposDoProduto(entrada: UpdateProductInput, barcode: string | null) {
    return {
      ...(entrada.barcode !== undefined ? { barcode } : {}),
      ...(entrada.description !== undefined ? { description: entrada.description ?? null } : {}),
      ...(entrada.kind !== undefined ? { kind: entrada.kind } : {}),
      ...(entrada.categoryId !== undefined ? { categoryId: entrada.categoryId ?? null } : {}),
      ...(entrada.labelName !== undefined ? { labelName: entrada.labelName ?? null } : {}),
      ...(entrada.labelModel !== undefined ? { labelModel: entrada.labelModel } : {}),
      ...(entrada.purchasePrice !== undefined
        ? { purchasePrice: entrada.purchasePrice ?? null }
        : {}),
      ...(entrada.costExtraPercent !== undefined
        ? { costExtraPercent: entrada.costExtraPercent ?? null }
        : {}),
      ...(entrada.costPrice !== undefined ? { costPrice: entrada.costPrice ?? null } : {}),
      ...(entrada.salePrice !== undefined ? { salePrice: entrada.salePrice ?? null } : {}),
      // Gravar um teto LIMPA o outro: o PATCH so com o percentual, num produto
      // que tinha teto em reais, deixaria os dois preenchidos - e o CHECK do
      // banco responderia com erro interno a uma troca legitima.
      ...(entrada.maxDiscountPercent !== undefined
        ? {
            maxDiscountPercent: entrada.maxDiscountPercent ?? null,
            ...(entrada.maxDiscountPercent ? { maxDiscountAmount: null } : {}),
          }
        : {}),
      ...(entrada.maxDiscountAmount !== undefined
        ? {
            maxDiscountAmount: entrada.maxDiscountAmount ?? null,
            ...(entrada.maxDiscountAmount ? { maxDiscountPercent: null } : {}),
          }
        : {}),
      ...(entrada.netWeight !== undefined ? { netWeight: entrada.netWeight ?? null } : {}),
      ...(entrada.grossWeight !== undefined ? { grossWeight: entrada.grossWeight ?? null } : {}),
      ...(entrada.width !== undefined ? { width: entrada.width ?? null } : {}),
      ...(entrada.height !== undefined ? { height: entrada.height ?? null } : {}),
      ...(entrada.depthCm !== undefined ? { depthCm: entrada.depthCm ?? null } : {}),
      ...(entrada.ncm !== undefined ? { ncm: entrada.ncm ?? null } : {}),
      ...(entrada.cest !== undefined ? { cest: entrada.cest ?? null } : {}),
      ...(entrada.taxOrigin !== undefined ? { taxOrigin: entrada.taxOrigin ?? null } : {}),
      ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
      ...(entrada.variantOf !== undefined ? { variantOf: entrada.variantOf ?? null } : {}),
    };
  }

  /**
   * O principal precisa existir nesta empresa e estar ativo no cadastro.
   *
   * A chave composta ja recusaria o de outra empresa; conferir aqui troca o
   * erro de chave estrangeira por uma frase. A regra de um nivel so fica no
   * gatilho, que tambem vale para a importacao.
   */
  private async exigirPrincipal(
    escopo: ScopedDb,
    variantOf: string | null | undefined,
    proprio: string | null,
  ): Promise<void> {
    if (!variantOf) return;
    if (variantOf === proprio) {
      throw new BadRequestException("Um produto não pode ser variação dele mesmo.");
    }
    const [linha] = await escopo.selectFrom(products, eq(products.id, variantOf)).limit(1);
    if (!linha || (linha as LinhaDeProduto).deletedAt) {
      throw new NotFoundException("Produto principal não encontrado nesta empresa.");
    }
  }

  private async gravarAtributos(
    tx: Parameters<Parameters<typeof withTenantTransaction>[2]>[0],
    productId: string,
    lista: readonly { attributeId: string; value: string }[],
    ator: Ator,
  ): Promise<void> {
    const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
    for (const item of lista) {
      if (item.value.length === 0) continue;
      const valueId = await this.atributos.valorPorTexto(tx, ator, item.attributeId, item.value);
      await escopo.insertInto(productAttributes, {
        productId,
        attributeId: item.attributeId,
        valueId,
        createdBy: ator.userId,
      });
    }
  }

  /**
   * Unidade e categoria precisam existir NESTA empresa.
   *
   * A chave estrangeira do banco garante que existem; ela nao garante que sao
   * da mesma empresa - `registry_units` e de todas as empresas, e a FK nao sabe
   * de escopo. Sem esta conferencia, um id copiado de outra empresa passaria a
   * chave estrangeira e a RLS o esconderia depois, deixando o produto com uma
   * unidade que a tela nao consegue exibir.
   */
  private async exigirReferencias(
    escopo: ScopedDb,
    unitId: string | undefined,
    categoryId: string | null | undefined,
    alternativas: readonly { unitId: string }[] | undefined,
  ): Promise<void> {
    const unidades = new Set<string>();
    if (unitId) unidades.add(unitId);
    for (const u of alternativas ?? []) unidades.add(u.unitId);

    for (const id of unidades) {
      const [linha] = await escopo.selectFrom(units, eq(units.id, id)).limit(1);
      if (!linha) throw new NotFoundException("Unidade não encontrada nesta empresa.");
    }
    if (categoryId) {
      const [linha] = await escopo.selectFrom(categories, eq(categories.id, categoryId)).limit(1);
      if (!linha) throw new NotFoundException("Categoria não encontrada nesta empresa.");
    }
  }

  private async gravarUnidades(
    escopo: ScopedDb,
    productId: string,
    alternativas:
      readonly { unitId: string; factor: string; barcode?: string | null }[] | undefined,
    ator: Ator,
  ): Promise<void> {
    for (const u of alternativas ?? []) {
      await escopo.insertInto(productUnits, {
        productId,
        unitId: u.unitId,
        factor: u.factor,
        barcode: u.barcode ? normalizarGtin(u.barcode) : null,
        createdBy: ator.userId,
      });
    }
  }

  private resumo(p: LinhaDeProduto, categoria: string | null, unidade: string): ProdutoResumo {
    return {
      id: p.id,
      sku: p.sku,
      barcode: p.barcode,
      name: p.name,
      kind: p.kind,
      categoryId: p.categoryId,
      categoryName: categoria,
      unitCode: unidade,
      salePrice: p.salePrice,
      isActive: p.isActive,
      variantOf: p.variantOf,
    };
  }
}

/**
 * A causa e procurada na CADEIA de erros, e nao so na mensagem de cima: o
 * Drizzle embrulha a falha numa mensagem sobre a consulta e guarda o erro do
 * driver em `cause`. Olhando so o embrulho, a violacao de indice unico chegava
 * ao operador como erro interno.
 */
function traduzirErro(erro: unknown): never {
  if (violouUnicidade(erro)) {
    throw new ConflictException("Já existe um produto com este código nesta empresa.");
  }
  // O gatilho das variacoes (migration 0006) fala com quem cadastra.
  const motivo = motivoDoBanco(erro);
  if (motivo.includes("variacao aponta para outra variacao")) {
    throw new BadRequestException(
      "O produto escolhido já é uma variação. Escolha o produto principal da família.",
    );
  }
  if (motivo.includes("ja tem variacoes")) {
    throw new BadRequestException(
      "Este produto já tem variações e não pode virar variação de outro.",
    );
  }
  throw erro;
}
