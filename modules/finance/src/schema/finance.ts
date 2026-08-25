import { boolean, date, index, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import {
  auditColumns,
  companies,
  idRef,
  instant,
  money,
  primaryId,
  softDelete,
} from "@nexora/core";

/**
 * A conta contabil.
 *
 * Hierarquica pelo `path`, como as categorias de produto: o balancete e lido
 * por grupo, e somar uma arvore exige saber quem esta debaixo de quem.
 */
export const accounts = pgTable(
  "finance_accounts",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    code: varchar("code", { length: 20 }).notNull(),
    name: text("name").notNull(),
    parentId: idRef("parent_id"),
    path: text("path").notNull(),
    /** `asset | liability | equity | revenue | expense`. */
    kind: varchar("kind", { length: 12 }).notNull(),
    /** `debit | credit` - o lado que AUMENTA o saldo desta conta. */
    normalSide: varchar("normal_side", { length: 6 }).notNull(),
    /** Analitica recebe lancamento; sintetica so soma as filhas. */
    isPostable: boolean("is_postable").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    uniqueIndex("uq_finance_account_codigo_idx").on(t.companyId, t.code),
    index("ix_finance_accounts_path_idx").on(t.companyId, t.path),
  ],
);

/** Onde o dinheiro foi gasto, do ponto de vista de gestao. */
export const costCenters = pgTable(
  "finance_cost_centers",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    code: varchar("code", { length: 20 }).notNull(),
    name: text("name").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [uniqueIndex("uq_finance_cost_center_codigo_idx").on(t.companyId, t.code)],
);

/**
 * O lancamento: o cabecalho do fato contabil.
 *
 * Sem `updated_at` de proposito: o razao e append-only, e uma coluna que diz
 * "alterado em" num livro que nao aceita alteracao so serviria para confundir.
 */
export const entries = pgTable(
  "finance_entries",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: idRef("branch_id").notNull(),
    number: varchar("number", { length: 32 }).notNull(),
    /** A data do FATO - que nao e a data em que alguem digitou. */
    entryDate: date("entry_date").notNull(),
    memo: text("memo"),
    /** `manual | sale | purchase | settlement | opening | adjustment`. */
    origin: varchar("origin", { length: 16 }).notNull().default("manual"),
    referenceId: idRef("reference_id"),
    /** O lancamento que este estorna. */
    reversesId: idRef("reverses_id"),
    createdAt: instant("created_at").notNull().defaultNow(),
    createdBy: idRef("created_by"),
  },
  (t) => [
    uniqueIndex("uq_finance_entry_numero_idx").on(t.companyId, t.number),
    index("ix_finance_entries_data_idx").on(t.companyId, t.entryDate),
    index("ix_finance_entries_origem_idx").on(t.companyId, t.origin, t.referenceId),
  ],
);

/**
 * A linha do lancamento: uma perna do debito ou do credito.
 *
 * `side` explicito e `amount` sempre positivo, em vez de valor com sinal: com
 * valor assinado, um sinal trocado produz um lancamento que FECHA e esta
 * errado. Aqui o banco recusa a linha sem sentido antes que ela exista.
 */
export const entryLines = pgTable(
  "finance_entry_lines",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    entryId: idRef("entry_id").notNull(),
    accountId: idRef("account_id").notNull(),
    costCenterId: idRef("cost_center_id"),
    partnerId: idRef("partner_id"),
    /** `debit | credit`. */
    side: varchar("side", { length: 6 }).notNull(),
    amount: money("amount").notNull(),
    memo: text("memo"),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_finance_lines_entry_idx").on(t.companyId, t.entryId),
    index("ix_finance_lines_conta_idx").on(t.companyId, t.accountId),
  ],
);
