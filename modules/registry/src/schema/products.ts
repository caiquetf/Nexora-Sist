import {
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import {
  auditColumns,
  companies,
  idRef,
  instant,
  money,
  primaryId,
  quantity,
  rate,
  softDelete,
} from "@nexora/core";

/**
 * Unidade de medida, por EMPRESA.
 *
 * Nao global: a mesma instalacao atende a loja que vende em "UN" e a
 * distribuidora que vende em "FD" (fardo). Uma lista fixa do fabricante viraria
 * pedido de suporte na primeira semana.
 */
export const units = pgTable(
  "registry_units",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    code: varchar("code", { length: 6 }).notNull(),
    name: text("name").notNull(),
    /** Casas decimais que a quantidade aceita nesta unidade. */
    decimals: smallint("decimals").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
  },
  (t) => [uniqueIndex("uq_registry_unit_code").on(t.companyId, t.code)],
);

/**
 * Categoria, hierarquica, com caminho materializado.
 *
 * `path` existe porque a pergunta real da tela nao e "filhos desta categoria",
 * e sim "todos os produtos ABAIXO dela, em qualquer profundidade". O caminho e
 * mantido pelo BANCO, por gatilho - inclusive quando a categoria muda de pai,
 * quando a subarvore inteira e reescrita.
 */
export const categories = pgTable(
  "registry_categories",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    parentId: idRef("parent_id"),
    name: text("name").notNull(),
    /** `/id-avo/id-pai/id/`. Escrito pelo gatilho; nunca pela aplicacao. */
    path: text("path").notNull().default(""),
    depth: smallint("depth").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
  },
  (t) => [index("ix_registry_category_path").on(t.companyId, t.path)],
);

export const PRODUCT_KINDS = ["product", "service"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];

export const products = pgTable(
  "registry_products",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    /** Unico por empresa. E a chave que a importacao de CSV usa. */
    sku: varchar("sku", { length: 60 }).notNull(),
    /** Nao unico de proposito: o mesmo GTIN aparece em embalagens diferentes. */
    barcode: varchar("barcode", { length: 20 }),
    name: text("name").notNull(),
    description: text("description"),
    kind: varchar("kind", { length: 16 }).notNull().default("product").$type<ProductKind>(),
    categoryId: idRef("category_id").references(() => categories.id),
    unitId: idRef("unit_id")
      .notNull()
      .references(() => units.id),

    /**
     * Preco de compra e custo financeiro (%) - registry:0010. Com o preco de
     * compra preenchido, `costPrice` e mantido pelo GATILHO, e nao pela
     * aplicacao: compra x (1 + %).
     */
    /** Nome abreviado para a etiqueta de prateleira (registry:0011). */
    labelName: varchar("label_name", { length: 30 }),
    /** Etiqueta de produto ou de roupa (com tamanho): migration 0013. */
    labelModel: varchar("label_model", { length: 10 }).notNull().default("produto"),
    purchasePrice: money("purchase_price"),
    costExtraPercent: numeric("cost_extra_percent", { precision: 9, scale: 4 }),
    costPrice: money("cost_price"),
    salePrice: money("sale_price"),
    /** Teto de desconto: percentual OU reais por unidade (registry:0008). */
    maxDiscountPercent: numeric("max_discount_percent", { precision: 9, scale: 4 }),
    maxDiscountAmount: money("max_discount_amount"),

    /** Sempre na unidade do SI: quilo e metro. */
    netWeight: quantity("net_weight"),
    grossWeight: quantity("gross_weight"),
    width: quantity("width"),
    height: quantity("height"),
    depthCm: quantity("depth_cm"),

    /** Fiscal: coletado na Fase 5, usado na 11. NCM errado e multa. */
    ncm: varchar("ncm", { length: 8 }),
    cest: varchar("cest", { length: 7 }),
    taxOrigin: varchar("tax_origin", { length: 1 }),

    /** Ja normalizado: minusculas, sem acento. Ver `domain/busca.ts`. */
    searchText: text("search_text").notNull().default(""),

    /**
     * O produto principal, quando este e uma variacao dele. Um nivel so: o
     * gatilho `variant_check` recusa cadeia. Ver migration 0006.
     */
    variantOf: idRef("variant_of"),

    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    uniqueIndex("uq_registry_product_sku").on(t.companyId, t.sku),
    index("ix_registry_product_categoria").on(t.companyId, t.categoryId),
    index("ix_registry_product_barcode").on(t.companyId, t.barcode),
  ],
);

/**
 * Unidade alternativa do produto, com o fator para a base.
 *
 * Por produto: "caixa" nao tem quantidade fixa - a de refrigerante tem 12 e a
 * de cerveja tem 24.
 */
export const productUnits = pgTable(
  "registry_product_units",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    productId: idRef("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    unitId: idRef("unit_id")
      .notNull()
      .references(() => units.id),
    /** Quantas unidades BASE cabem em uma desta. Caixa de 12: fator 12. */
    factor: rate("factor").notNull(),
    barcode: varchar("barcode", { length: 20 }),
    ...auditColumns,
  },
  (t) => [
    uniqueIndex("uq_registry_product_unit").on(t.productId, t.unitId),
    index("ix_registry_product_unit_product").on(t.companyId, t.productId),
  ],
);

/**
 * Indice invertido da busca de produto.
 *
 * Uma linha por palavra, por produto, mantida pelo BANCO por gatilho. Existe
 * porque, sob Row Level Security, o PostgreSQL nao aplica operador que nao seja
 * `leakproof` antes da clausula da policy - e `@@` e `LIKE` nao sao. Com um
 * indice de texto normal, a busca varria todas as linhas da empresa; com este,
 * ela vira um INTERVALO (`>=` e `<`, que sao leakproof) e usa indice.
 *
 * Ver `migrations/0003_busca_de_produto.sql` para a medicao que levou a isto.
 */
export const productTerms = pgTable(
  "registry_product_terms",
  {
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    productId: idRef("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
  },
  (t) => [index("ix_registry_product_terms").on(t.companyId, t.term, t.productId)],
);

/**
 * Atributo de produto, por empresa: "Santo / devocao", "Material", "Tamanho".
 *
 * Linha, e nao coluna: cada segmento cadastra os proprios, sem migration.
 */
export const attributes = pgTable("registry_attributes", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  name: text("name").notNull(),
  position: smallint("position").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  ...auditColumns,
});

/**
 * Valor de um atributo. Lista fechada: com texto livre no produto, "Resina" e
 * "resina " viram dois materiais e o filtro esconde metade das pecas.
 */
export const attributeValues = pgTable("registry_attribute_values", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  attributeId: idRef("attribute_id").notNull(),
  value: text("value").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  ...auditColumns,
});

/** O valor que o produto tem em cada atributo. Um por atributo. */
export const productAttributes = pgTable(
  "registry_product_attributes",
  {
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    productId: idRef("product_id").notNull(),
    attributeId: idRef("attribute_id").notNull(),
    valueId: idRef("value_id").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    createdBy: idRef("created_by"),
  },
  (t) => [primaryKey({ columns: [t.productId, t.attributeId] })],
);

/**
 * Tabela de preco: "Paroquias", "Revenda". Ajuste percentual sobre o preco de
 * venda e, quando precisa, preco fixo por produto (migration registry:0007).
 */
export const priceTables = pgTable("registry_price_tables", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  name: text("name").notNull(),
  /** -10 e dez por cento abaixo do preco de venda. */
  adjustmentPercent: numeric("adjustment_percent", { precision: 9, scale: 4 })
    .notNull()
    .default("0"),
  isActive: boolean("is_active").notNull().default(true),
  notes: text("notes"),
  ...auditColumns,
});

/** Preco fixo de um produto numa tabela. Vence o ajuste da tabela. */
export const priceTableItems = pgTable(
  "registry_price_table_items",
  {
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    tableId: idRef("table_id").notNull(),
    productId: idRef("product_id").notNull(),
    price: money("price").notNull(),
    ...auditColumns,
  },
  (t) => [primaryKey({ columns: [t.tableId, t.productId] })],
);

/**
 * A fila de etiquetas da empresa (migration 0012): o que falta imprimir, com
 * quantas de cada produto e em qual modelo.
 */
export const labelQueue = pgTable("registry_label_queue", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  productId: idRef("product_id").notNull(),
  quantity: integer("quantity").notNull(),
  model: varchar("model", { length: 10 }).notNull().default("produto"),
  ...auditColumns,
});
