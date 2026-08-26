import { sql } from "drizzle-orm";
import { boolean, integer, pgTable, varchar } from "drizzle-orm/pg-core";
import { auditColumns, companies, idRef, primaryId, rate } from "@nexora/core";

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
