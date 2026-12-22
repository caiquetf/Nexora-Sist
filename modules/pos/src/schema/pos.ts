import { boolean, index, jsonb, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import {
  auditColumns,
  branches,
  companies,
  idRef,
  instant,
  money,
  primaryId,
  softDelete,
} from "@nexora/core";

/**
 * O terminal: o ponto de venda fisico.
 *
 * Existe como cadastro porque a conferencia e POR TERMINAL - duas gavetas no
 * mesmo balcao sao dois caixas, e somá-las esconderia a diferenca de uma dentro
 * da outra.
 */
export const terminals = pgTable(
  "pos_terminals",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: idRef("branch_id").notNull(),
    code: varchar("code", { length: 20 }).notNull(),
    name: text("name").notNull(),
    /** De onde a mercadoria do balcao sai. Ninguem escolhe depósito com o cliente na frente. */
    warehouseId: idRef("warehouse_id"),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [uniqueIndex("uq_pos_terminal_codigo").on(t.companyId, t.branchId, t.code)],
);

/**
 * A sessao de caixa: o turno de um operador num terminal.
 *
 * Os valores do fechamento sao FATO HISTORICO daquele turno. Recalcular o
 * esperado na leitura, meses depois, daria um numero diferente se qualquer
 * movimento fosse corrigido - e a conferencia que o operador assinou deixaria
 * de existir.
 *
 * UMA sessao aberta por terminal, garantido pelo indice unico parcial da
 * migration 0001 - e nao por uma leitura seguida de escrita, que dois cliques
 * simultaneos atravessam.
 */
export const sessions = pgTable(
  "pos_sessions",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: idRef("branch_id").notNull(),
    terminalId: idRef("terminal_id").notNull(),
    number: text("number").notNull(),

    /** Quem abriu e quem fechou podem ser pessoas diferentes: a troca de turno. */
    openedBy: idRef("opened_by").notNull(),
    closedBy: idRef("closed_by"),

    status: varchar("status", { length: 10 }).notNull().default("open"),
    openedAt: instant("opened_at").notNull(),
    closedAt: instant("closed_at"),

    openingAmount: money("opening_amount").notNull(),

    /** Nulos enquanto aberta: `null` e "não conferido", zero seria "bateu". */
    expectedAmount: money("expected_amount"),
    countedAmount: money("counted_amount"),
    differenceAmount: money("difference_amount"),
    differenceReason: text("difference_reason"),

    notes: text("notes"),
    ...auditColumns,
  },
  (t) => [
    uniqueIndex("uq_pos_session_numero").on(t.companyId, t.branchId, t.number),
    index("ix_pos_sessions_terminal").on(t.companyId, t.terminalId, t.openedAt),
  ],
);

/**
 * Sangria e suprimento. Append-only, como o livro de estoque.
 *
 * O sentido esta no `kind`, e o valor e sempre positivo: valor com sinal e a
 * origem classica do movimento que some da soma.
 */
export const cashMovements = pgTable(
  "pos_cash_movements",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    sessionId: idRef("session_id").notNull(),
    kind: varchar("kind", { length: 12 }).notNull(),
    amount: money("amount").notNull(),
    /** Obrigatorio: uma sangria sem motivo e dinheiro que sumiu com autorizacao. */
    reason: text("reason").notNull(),
    occurredAt: instant("occurred_at").notNull(),
    createdAt: instant("created_at").notNull(),
    createdBy: idRef("created_by"),
  },
  (t) => [index("ix_pos_cash_movements_sessao").on(t.companyId, t.sessionId, t.occurredAt)],
);

/**
 * Como cada venda de balcao foi paga.
 *
 * Tabela e nao coluna porque uma venda pode ter varias linhas: metade no
 * cartao, metade em dinheiro. `saleId` aponta para o documento do modulo de
 * Vendas - o PDV nao guarda venda propria.
 */
export const payments = pgTable(
  "pos_payments",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    sessionId: idRef("session_id").notNull(),
    saleId: idRef("sale_id").notNull(),
    method: varchar("method", { length: 12 }).notNull(),
    amount: money("amount").notNull(),
    /** O troco sai da gaveta e NAO e sangria. Sem esta coluna o caixa fecharia em falta. */
    changeAmount: money("change_amount").notNull(),
    /** Autorizacao do cartao, id do pix: o que se cita quando a operadora contesta. */
    authorization: text("authorization"),
    occurredAt: instant("occurred_at").notNull(),
    createdAt: instant("created_at").notNull(),
    createdBy: idRef("created_by"),
  },
  (t) => [
    index("ix_pos_payments_sessao").on(t.companyId, t.sessionId, t.occurredAt),
    index("ix_pos_payments_venda").on(t.companyId, t.saleId),
  ],
);

/** Reexportado para o teste de isolamento montar cenario com filial. */
export { branches };

/** Um item da venda em espera: o codigo bipado e a quantidade, sem preco. */
export interface ItemEmEspera {
  readonly codigo: string;
  readonly quantity: string;
}

/**
 * A venda em espera: o que estava na tela quando o cliente foi buscar algo.
 *
 * Nao e venda - nao baixa estoque nem guarda preco (ver a migration 0004). Fica
 * por terminal, e nao por turno, para sobreviver a troca de operador.
 */
export const heldSales = pgTable(
  "pos_held_sales",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    terminalId: idRef("terminal_id").notNull(),
    label: text("label"),
    customerId: idRef("customer_id"),
    customerName: text("customer_name"),
    items: jsonb("items").$type<ItemEmEspera[]>().notNull(),
    ...auditColumns,
  },
  (t) => [index("ix_pos_held_sales_terminal").on(t.companyId, t.terminalId, t.createdAt)],
);

/**
 * A conta do cliente: credito na loja (saldo positivo) e crediario (negativo).
 *
 * `balance` e DERIVADO e mantido pelo gatilho (migration 0005), recalculando do
 * zero a cada lancamento: a aplicacao nunca o escreve.
 */
export const customerAccounts = pgTable("pos_customer_accounts", {
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  customerId: idRef("customer_id").notNull(),
  creditLimit: money("credit_limit").notNull(),
  balance: money("balance").notNull(),
  ...auditColumns,
});

/** Os lancamentos da conta, com sinal. Append-only: corrige-se com outro. */
export const accountEntries = pgTable(
  "pos_account_entries",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    customerId: idRef("customer_id").notNull(),
    kind: varchar("kind", { length: 20 }).notNull(),
    amount: money("amount").notNull(),
    method: varchar("method", { length: 12 }),
    sessionId: idRef("session_id"),
    saleId: idRef("sale_id"),
    exchangeId: idRef("exchange_id"),
    reason: text("reason"),
    occurredAt: instant("occurred_at").notNull(),
    createdAt: instant("created_at").notNull(),
    createdBy: idRef("created_by"),
  },
  (t) => [index("ix_pos_account_entries_cliente").on(t.companyId, t.customerId, t.occurredAt)],
);

/** A troca: o que voltou e quanto valeu. O que foi levado e uma venda comum. */
export const exchanges = pgTable(
  "pos_exchanges",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    sessionId: idRef("session_id").notNull(),
    customerId: idRef("customer_id"),
    saleId: idRef("sale_id"),
    creditTotal: money("credit_total").notNull(),
    appliedTotal: money("applied_total").notNull(),
    surplusTotal: money("surplus_total").notNull(),
    notes: text("notes"),
    occurredAt: instant("occurred_at").notNull(),
    createdAt: instant("created_at").notNull(),
    createdBy: idRef("created_by"),
  },
  (t) => [index("ix_pos_exchanges_sessao").on(t.companyId, t.sessionId, t.occurredAt)],
);

export const exchangeItems = pgTable(
  "pos_exchange_items",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    exchangeId: idRef("exchange_id").notNull(),
    productId: idRef("product_id").notNull(),
    codigo: text("codigo").notNull(),
    description: text("description").notNull(),
    unitCode: text("unit_code").notNull(),
    quantity: money("quantity").notNull(),
    unitValue: money("unit_value").notNull(),
    total: money("total").notNull(),
    defective: boolean("defective").notNull(),
  },
  (t) => [index("ix_pos_exchange_items_troca").on(t.companyId, t.exchangeId)],
);
