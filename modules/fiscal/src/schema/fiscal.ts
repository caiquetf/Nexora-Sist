import { sql } from "drizzle-orm";
import { boolean, integer, pgTable, text, varchar } from "drizzle-orm/pg-core";
import {
  auditColumns,
  branches,
  companies,
  idRef,
  instant,
  money,
  primaryId,
  quantity,
  rate,
} from "@nexora/core";
import type {
  AmbienteFiscal,
  EstadoDoDocumento,
  ModeloFiscal,
  TipoDeEvento,
} from "../domain/documento.js";

/**
 * A regra tributaria: a tabela que decide o imposto.
 *
 * As dimensoes aceitam NULO como CURINGA, e vence a mais especifica que casa.
 * A precedencia e fixa - produto > NCM > UF > perfil > operacao - e o peso e
 * coluna GERADA pelo banco: a aplicacao nao o escreve e nao tem como esquecer
 * de recalcula-lo. O resto da decisao esta na migration `0001`.
 */
export const fiscalTaxRules = pgTable("fiscal_tax_rules", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),

  /** Dimensoes. Nulo e curinga. */
  productId: idRef("product_id"),
  ncm: varchar("ncm", { length: 8 }),
  destinationState: varchar("destination_state", { length: 2 }),
  customerProfile: varchar("customer_profile", { length: 20 }),
  operation: varchar("operation", { length: 20 }),

  /** CFOP sugerido: so a natureza importa, o primeiro digito o dominio resolve. */
  cfop: varchar("cfop", { length: 4 }),

  icmsSituation: varchar("icms_situation", { length: 3 }).notNull(),
  icmsRate: rate("icms_rate").notNull(),
  icmsBaseReduction: rate("icms_base_reduction").notNull(),
  fcpRate: rate("fcp_rate").notNull(),
  icmsStRate: rate("icms_st_rate").notNull(),
  mva: rate("mva").notNull(),
  icmsStBaseReduction: rate("icms_st_base_reduction").notNull(),
  ipiRate: rate("ipi_rate").notNull(),
  pisRate: rate("pis_rate").notNull(),
  cofinsRate: rate("cofins_rate").notNull(),
  ipiInIcmsBase: boolean("ipi_in_icms_base").notNull().default(false),

  /**
   * Peso da regra na disputa, MANTIDO PELO BANCO.
   *
   * Sem `.default()` e sem escrita: e coluna gerada. Declara-la aqui como campo
   * comum permitiria a um `insert` informa-la, e o PostgreSQL recusaria a
   * escrita com uma mensagem que nao fala de regra tributaria nenhuma.
   */
  specificity: integer("specificity").notNull().generatedAlwaysAs(sqlDaEspecificidade()),

  ...auditColumns,
});

/**
 * A mesma expressao da migration.
 *
 * O drizzle precisa conhecer a coluna gerada para nao tentar escreve-la; a
 * VERDADE dela e a migration, que e o que roda no banco do cliente. Escrita
 * aqui como texto, e nao reimplementada em TypeScript, porque duas
 * implementacoes da mesma regra sao duas coisas para divergir.
 */
function sqlDaEspecificidade() {
  return sql`
    (CASE WHEN "product_id"        IS NULL THEN 0 ELSE 16 END) +
    (CASE WHEN "ncm"               IS NULL THEN 0 ELSE  8 END) +
    (CASE WHEN "destination_state" IS NULL THEN 0 ELSE  4 END) +
    (CASE WHEN "customer_profile"  IS NULL THEN 0 ELSE  2 END) +
    (CASE WHEN "operation"         IS NULL THEN 0 ELSE  1 END)
  `;
}

/**
 * A serie de numeracao fiscal.
 *
 * Uma por (filial, modelo, serie). O `environment` aqui e a configuracao de
 * HOJE; o do documento e o fato daquela emissao - ver a migration 0002.
 */
export const fiscalSeries = pgTable("fiscal_series", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  branchId: idRef("branch_id")
    .notNull()
    .references(() => branches.id),

  model: varchar("model", { length: 2 }).notNull().$type<ModeloFiscal>(),
  series: integer("series").notNull(),
  environment: varchar("environment", { length: 1 }).notNull().$type<AmbienteFiscal>(),
  isActive: boolean("is_active").notNull().default(true),

  /** Prazo de cancelamento em horas. Vem da UF, e nao do software. */
  cancelWindowHours: integer("cancel_window_hours").notNull().default(24),

  ...auditColumns,
});

/**
 * O documento fiscal.
 *
 * Totais e tributos sao FATO da emissao, e nao valor derivado: uma regra
 * tributaria corrigida amanha nao muda o imposto de uma nota autorizada ontem.
 */
export const fiscalDocuments = pgTable("fiscal_documents", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  branchId: idRef("branch_id")
    .notNull()
    .references(() => branches.id),
  seriesId: idRef("series_id").notNull(),

  model: varchar("model", { length: 2 }).notNull().$type<ModeloFiscal>(),
  series: integer("series").notNull(),
  /** Nulo apenas em rascunho: numerar um rascunho gastaria numero. */
  number: integer("number"),
  environment: varchar("environment", { length: 1 }).notNull().$type<AmbienteFiscal>(),

  status: varchar("status", { length: 20 })
    .notNull()
    .$type<EstadoDoDocumento>()
    .default("rascunho"),

  accessKey: varchar("access_key", { length: 44 }),
  numericCode: varchar("numeric_code", { length: 8 }),

  customerId: idRef("customer_id"),
  customerName: text("customer_name"),
  customerDocument: varchar("customer_document", { length: 20 }),

  issuedAt: instant("issued_at"),
  authorizedAt: instant("authorized_at"),

  protocol: varchar("protocol", { length: 20 }),
  sefazStatus: varchar("sefaz_status", { length: 4 }),
  sefazMessage: text("sefaz_message"),
  xml: text("xml"),

  origin: varchar("origin", { length: 20 }),
  originId: idRef("origin_id"),

  itemsTotal: money("items_total").notNull(),
  discountTotal: money("discount_total").notNull(),
  freightTotal: money("freight_total").notNull(),
  insuranceTotal: money("insurance_total").notNull(),
  otherTotal: money("other_total").notNull(),
  icmsBaseTotal: money("icms_base_total").notNull(),
  icmsTotal: money("icms_total").notNull(),
  icmsStTotal: money("icms_st_total").notNull(),
  fcpTotal: money("fcp_total").notNull(),
  ipiTotal: money("ipi_total").notNull(),
  pisTotal: money("pis_total").notNull(),
  cofinsTotal: money("cofins_total").notNull(),
  documentTotal: money("document_total").notNull(),

  ...auditColumns,
});

/** Uma linha da nota, com o imposto DELA calculado na emissao. */
export const fiscalDocumentItems = pgTable("fiscal_document_items", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  documentId: idRef("document_id").notNull(),
  lineNumber: integer("line_number").notNull(),

  productId: idRef("product_id"),
  productCode: varchar("product_code", { length: 60 }).notNull(),
  description: text("description").notNull(),
  ncm: varchar("ncm", { length: 8 }),
  cest: varchar("cest", { length: 7 }),
  unit: varchar("unit", { length: 6 }).notNull(),
  barcode: varchar("barcode", { length: 20 }),

  cfop: varchar("cfop", { length: 4 }).notNull(),
  quantity: quantity("quantity").notNull(),
  unitPrice: money("unit_price").notNull(),
  lineTotal: money("line_total").notNull(),
  discount: money("discount").notNull(),
  freight: money("freight").notNull(),
  insurance: money("insurance").notNull(),
  other: money("other").notNull(),

  taxOrigin: varchar("tax_origin", { length: 1 }).notNull(),
  icmsSituation: varchar("icms_situation", { length: 3 }).notNull(),

  icmsBase: money("icms_base").notNull(),
  icmsRate: rate("icms_rate").notNull(),
  icmsValue: money("icms_value").notNull(),
  fcpBase: money("fcp_base").notNull(),
  fcpValue: money("fcp_value").notNull(),
  icmsStBase: money("icms_st_base").notNull(),
  icmsStValue: money("icms_st_value").notNull(),
  ipiBase: money("ipi_base").notNull(),
  ipiRate: rate("ipi_rate").notNull(),
  ipiValue: money("ipi_value").notNull(),
  pisBase: money("pis_base").notNull(),
  pisValue: money("pis_value").notNull(),
  cofinsBase: money("cofins_base").notNull(),
  cofinsValue: money("cofins_value").notNull(),

  createdAt: instant("created_at")
    .notNull()
    .default(sql`now()`),
  updatedAt: instant("updated_at")
    .notNull()
    .default(sql`now()`),
});

/**
 * O que a SEFAZ respondeu, em ordem.
 *
 * Append-only garantido por gatilho: reescrever um evento apagaria a prova de
 * que ele aconteceu, e e essa prova que a fiscalizacao pede.
 */
export const fiscalEvents = pgTable("fiscal_events", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  documentId: idRef("document_id").notNull(),

  kind: varchar("kind", { length: 30 }).notNull().$type<TipoDeEvento>(),
  sequence: integer("sequence").notNull().default(1),

  protocol: varchar("protocol", { length: 20 }),
  sefazStatus: varchar("sefaz_status", { length: 4 }),
  sefazMessage: text("sefaz_message"),
  reason: text("reason"),
  xml: text("xml"),

  occurredAt: instant("occurred_at")
    .notNull()
    .default(sql`now()`),
  createdAt: instant("created_at")
    .notNull()
    .default(sql`now()`),
  createdBy: idRef("created_by"),
});
