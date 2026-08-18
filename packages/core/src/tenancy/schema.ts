import { boolean, index, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { auditColumns, idRef, instant, primaryId, softDelete } from "../persistence/columns.js";

/**
 * Empresa. A raiz de todo dado de negocio.
 *
 * Uma instalacao do NEXORA atende uma ou mais empresas conforme a edicao
 * licenciada. O modelo ja e multiempresa aqui dentro, o que mantem a porta
 * aberta para o SaaS futuro sem custo nenhum agora (ARCHITECTURE.md 5.3).
 */
export const companies = pgTable(
  "companies",
  {
    id: primaryId(),
    legalName: text("legal_name").notNull(),
    tradeName: text("trade_name"),
    /** CNPJ ou CPF, apenas digitos. */
    document: varchar("document", { length: 32 }).notNull(),
    /** Moeda dos livros. Toda conversao cambial aterrissa nela. */
    baseCurrency: varchar("base_currency", { length: 3 }).notNull().default("BRL"),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [uniqueIndex("uq_companies_document").on(t.document)],
);

/**
 * Filial. Onde as operacoes acontecem.
 *
 * Documento, estoque e caixa pertencem a uma filial, nao a empresa: e a filial
 * que tem serie de numeracao, deposito e responsavel.
 */
export const branches = pgTable(
  "branches",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    code: varchar("code", { length: 16 }).notNull(),
    name: text("name").notNull(),
    document: varchar("document", { length: 32 }),
    isHeadquarters: boolean("is_headquarters").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    uniqueIndex("uq_branches_company_code").on(t.companyId, t.code),
    index("ix_branches_company").on(t.companyId),
  ],
);

/**
 * Configuracao hierarquica: sistema -> empresa -> filial -> usuario.
 *
 * A resolucao pega o valor mais especifico que existir. Guardar cada nivel como
 * uma linha, em vez de um blob por empresa, permite saber QUEM definiu um valor
 * e em que nivel - o que importa quando o cliente pergunta por que uma filial
 * se comporta diferente da outra.
 */
export const settings = pgTable(
  "settings",
  {
    id: primaryId(),
    companyId: idRef("company_id").references(() => companies.id),
    branchId: idRef("branch_id").references(() => branches.id),
    // A foreign key e criada em 0006_settings_user_fk.sql: declara-la aqui
    // exigiria importar `users`, que por sua vez importa este arquivo.
    userId: idRef("user_id"),
    key: varchar("key", { length: 128 }).notNull(),
    value: text("value").notNull(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
    updatedBy: idRef("updated_by"),
  },
  (t) => [
    // Ver 0002_unique_nulls_not_distinct.sql: o indice real usa NULLS NOT
    // DISTINCT, porque NULL aqui e o nivel sistema, nao ausencia de valor.
    uniqueIndex("uq_settings_scope").on(t.key, t.companyId, t.branchId, t.userId),
    index("ix_settings_company_key").on(t.companyId, t.key),
  ],
);
