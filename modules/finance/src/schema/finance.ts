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
    // Com a FILIAL: a numeracao e por filial, e sem ela a segunda filial
    // colidiria no primeiro lancamento (migration 0004).
    uniqueIndex("uq_finance_entry_numero_idx").on(t.companyId, t.branchId, t.number),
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

/** Conta bancaria, e a conta CONTABIL que ela representa. */
export const bankAccounts = pgTable("finance_bank_accounts", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  branchId: idRef("branch_id").notNull(),
  name: text("name").notNull(),
  bankCode: varchar("bank_code", { length: 8 }),
  agency: varchar("agency", { length: 16 }),
  number: varchar("number", { length: 24 }),
  accountId: idRef("account_id").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  ...auditColumns,
  ...softDelete,
});

/**
 * O titulo: a receber ou a pagar.
 *
 * `settledAmount` e `status` sao MANTIDOS POR GATILHO. Nenhum caminho da
 * aplicacao os escreve - e a mesma decisao do saldo de estoque.
 */
export const documents = pgTable(
  "finance_documents",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: idRef("branch_id").notNull(),
    number: varchar("number", { length: 32 }).notNull(),
    /** `receivable | payable`. */
    kind: varchar("kind", { length: 12 }).notNull(),
    partnerId: idRef("partner_id").notNull(),
    description: text("description"),
    issueDate: date("issue_date").notNull(),
    dueDate: date("due_date").notNull(),
    amount: money("amount").notNull(),
    settledAmount: money("settled_amount").notNull().default("0"),
    /** `open | partial | settled | cancelled`. */
    status: varchar("status", { length: 12 }).notNull().default("open"),
    accountId: idRef("account_id").notNull(),
    costCenterId: idRef("cost_center_id"),
    origin: varchar("origin", { length: 16 }).notNull().default("manual"),
    referenceId: idRef("reference_id"),
    /** O lancamento da emissao. Sem ele o titulo nao existe. */
    entryId: idRef("entry_id").notNull(),
    cancelledAt: instant("cancelled_at"),
    cancelReason: text("cancel_reason"),
    ...auditColumns,
  },
  (t) => [
    uniqueIndex("uq_finance_document_numero_idx").on(t.companyId, t.branchId, t.number),
    index("ix_finance_documents_parceiro_idx").on(t.companyId, t.partnerId, t.dueDate),
    index("ix_finance_documents_vencimento_idx").on(t.companyId, t.dueDate, t.number, t.id),
  ],
);

/** A baixa. Append-only: desfazer e lancar o estorno da baixa. */
export const settlements = pgTable(
  "finance_settlements",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    documentId: idRef("document_id").notNull(),
    /** `settlement | reversal`. */
    kind: varchar("kind", { length: 12 }).notNull().default("settlement"),
    reversesId: idRef("reverses_id"),
    settlementDate: date("settlement_date").notNull(),
    /** Quanto do PRINCIPAL foi amortizado. Desconto e juro sao fatos a parte. */
    amount: money("amount").notNull(),
    discount: money("discount").notNull().default("0"),
    interest: money("interest").notNull().default("0"),
    bankAccountId: idRef("bank_account_id"),
    entryId: idRef("entry_id").notNull(),
    notes: text("notes"),
    createdAt: instant("created_at").notNull().defaultNow(),
    createdBy: idRef("created_by"),
  },
  (t) => [
    index("ix_finance_settlements_documento_idx").on(t.companyId, t.documentId),
    index("ix_finance_settlements_data_idx").on(t.companyId, t.settlementDate),
  ],
);

/**
 * A linha do extrato bancario, como o banco a mandou.
 *
 * Guardada separada da baixa de proposito: e o que permite responder "o banco
 * cobrou algo que eu nao lancei?", pergunta que um simples campo "conciliado"
 * na baixa nao responde - e que e justamente a que pega tarifa nao combinada.
 */
export const statementLines = pgTable(
  "finance_statement_lines",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    bankAccountId: idRef("bank_account_id").notNull(),
    /** O identificador do banco (FITID). Torna a reimportacao idempotente. */
    externalId: varchar("external_id", { length: 120 }).notNull(),
    postedAt: date("posted_at").notNull(),
    /** Com SINAL: positivo entra, negativo sai - como o extrato. */
    amount: money("amount").notNull(),
    description: text("description").notNull().default(""),
    settlementId: idRef("settlement_id"),
    matchedAt: instant("matched_at"),
    matchedBy: idRef("matched_by"),
    importedAt: instant("imported_at").notNull().defaultNow(),
    importedBy: idRef("imported_by"),
  },
  (t) => [
    uniqueIndex("uq_finance_statement_externo_idx").on(t.companyId, t.bankAccountId, t.externalId),
    index("ix_finance_statement_data_idx").on(t.companyId, t.bankAccountId, t.postedAt),
  ],
);
