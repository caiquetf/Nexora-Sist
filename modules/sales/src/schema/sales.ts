import { sql } from "drizzle-orm";
import {
  boolean,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import {
  auditColumns,
  branches,
  companies,
  idRef,
  instant,
  money,
  primaryId,
  quantity,
} from "@nexora/core";

/**
 * O documento de venda: orcamento, pedido e venda, com STATUS.
 *
 * Um documento, e nao tres tabelas. Separa-los obrigaria a copiar itens a cada
 * avanco, e e na copia que os dados divergem - o preco muda sozinho, e alguem
 * descobre meses depois que o pedido nao bate com o orcamento aprovado.
 */
export const orders = pgTable(
  "sales_orders",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: idRef("branch_id")
      .notNull()
      .references(() => branches.id),
    /** Numero de orcamento: emitido ao nascer. */
    quoteNumber: text("quote_number"),
    /** Numero de PEDIDO: so quando ele vira pedido. Ver a nota na migration. */
    orderNumber: text("order_number"),
    /** Cliente, do modulo Cadastros. */
    customerId: idRef("customer_id").notNull(),
    salespersonId: idRef("salesperson_id"),
    status: varchar("status", { length: 12 }).notNull().default("quote"),
    /** De onde a mercadoria sai, escolhido no documento. */
    warehouseId: idRef("warehouse_id"),

    itemsTotal: money("items_total").notNull(),
    discount: money("discount").notNull(),
    addition: money("addition").notNull(),
    freight: money("freight").notNull(),
    total: money("total").notNull(),

    /** Congelados no fechamento: mudar a regra amanha nao reescreve o que foi pago. */
    commissionRate: money("commission_rate"),
    commissionValue: money("commission_value"),

    notes: text("notes"),
    issuedAt: instant("issued_at").notNull(),
    confirmedAt: instant("confirmed_at"),
    fulfilledAt: instant("fulfilled_at"),
    /** Quando a mercadoria de fato saiu. `null` = concluida mas ainda nao baixada. */
    stockAppliedAt: instant("stock_applied_at"),
    closedAt: instant("closed_at"),
    /** Data prometida ao cliente, na encomenda. Data, e nao instante: nao tem hora. */
    expectedDate: date("expected_date"),
    /** Soma dos sinais menos as devolucoes. So o GATILHO escreve (migration 0005). */
    depositTotal: money("deposit_total").notNull().default("0"),
    /** Quanto do desconto dos itens veio da regra de pagamento (Pix/dinheiro). */
    paymentDiscount: money("payment_discount").notNull().default("0"),
    /** O premio do cartao fidelidade usado nesta venda (ja somado em `discount`). */
    loyaltyDiscount: money("loyalty_discount").notNull().default("0"),
    ...auditColumns,
  },
  (t) => [
    // Com a FILIAL: a numeracao e por filial, e sem ela a segunda filial
    // colidiria na primeira emissao (migration 0004).
    uniqueIndex("uq_sales_order_numero").on(t.companyId, t.branchId, t.orderNumber),
    index("ix_sales_orders_cliente").on(t.companyId, t.customerId, t.issuedAt),
    index("ix_sales_orders_status").on(t.companyId, t.status, t.issuedAt),
  ],
);

/**
 * O item, com o PRECO DO MOMENTO.
 *
 * Ler o preco do cadastro na hora de imprimir faria o documento mudar sozinho
 * num reajuste - e o cliente que aprovou R$ 100 receberia uma nota de R$ 120
 * sem que ninguem tivesse alterado o pedido.
 */
export const orderItems = pgTable(
  "sales_order_items",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    orderId: idRef("order_id").notNull(),
    productId: idRef("product_id").notNull(),
    description: text("description").notNull(),
    unitCode: varchar("unit_code", { length: 6 }).notNull().default("UN"),
    quantity: quantity("quantity").notNull(),
    unitPrice: money("unit_price").notNull(),
    discount: money("discount").notNull(),
    total: money("total").notNull(),
    ...auditColumns,
  },
  (t) => [index("ix_sales_order_items_pedido").on(t.companyId, t.orderId)],
);

/**
 * As transicoes de status, uma linha por mudanca.
 *
 * A auditoria do kernel ja registra quem fez o que; esta tabela existe para a
 * TELA. "Quem cancelou este pedido, quando, e por que" e pergunta do dia a dia,
 * e responde-la varrendo a auditoria da empresa inteira e caro - ninguem faz.
 */
export const orderEvents = pgTable(
  "sales_order_events",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    orderId: idRef("order_id").notNull(),
    fromStatus: varchar("from_status", { length: 12 }),
    toStatus: varchar("to_status", { length: 12 }).notNull(),
    reason: text("reason"),
    occurredAt: instant("occurred_at").notNull(),
    createdBy: idRef("created_by"),
  },
  (t) => [index("ix_sales_order_events_pedido").on(t.companyId, t.orderId, t.occurredAt)],
);

/**
 * O dinheiro que chegou antes da mercadoria: sinal, ou a devolucao dele.
 *
 * Append-only no banco. Quando cabe cada um, e o limite do que se devolve,
 * tambem: ver o gatilho `sinal_conferir` na migration 0005.
 */
export const orderDeposits = pgTable(
  "sales_order_deposits",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    orderId: idRef("order_id").notNull(),
    kind: varchar("kind", { length: 8 }).notNull(),
    amount: money("amount").notNull(),
    method: varchar("method", { length: 12 }).notNull(),
    receivedAt: instant("received_at").notNull().defaultNow(),
    notes: text("notes"),
    createdAt: instant("created_at").notNull().defaultNow(),
    createdBy: idRef("created_by"),
  },
  (t) => [index("ix_sales_order_deposits_pedido").on(t.companyId, t.orderId, t.receivedAt)],
);

/**
 * A politica de desconto da loja: uma linha por empresa (sales:0006). Ausente,
 * vale limite zero para todos menos o dono.
 */
export const discountPolicy = pgTable("sales_discount_policy", {
  companyId: idRef("company_id")
    .primaryKey()
    .references(() => companies.id),
  defaultLimitPercent: numeric("default_limit_percent", { precision: 9, scale: 4 })
    .notNull()
    .default("0"),
  /** "No dinheiro ou no Pix, 10%": regra da loja, oferecida no balcao. */
  paymentDiscountPercent: numeric("payment_discount_percent", { precision: 9, scale: 4 })
    .notNull()
    .default("0"),
  paymentDiscountMethods: text("payment_discount_methods")
    .array()
    .notNull()
    .default(sql`ARRAY['cash', 'pix']::text[]`),
  ...auditColumns,
});

/** O limite de uma pessoa, quando difere do padrao. Nulo e sem limite. */
export const discountUserLimits = pgTable(
  "sales_discount_user_limits",
  {
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    userId: idRef("user_id").notNull(),
    limitPercent: numeric("limit_percent", { precision: 9, scale: 4 }),
    ...auditColumns,
  },
  (t) => [primaryKey({ columns: [t.companyId, t.userId] })],
);

/** A regra do cartao fidelidade da loja (sales:0008). Ausente, desligado. */
export const loyaltyProgram = pgTable("sales_loyalty_program", {
  companyId: idRef("company_id")
    .primaryKey()
    .references(() => companies.id),
  isActive: boolean("is_active").notNull().default(false),
  stepAmount: money("step_amount").notNull().default("100"),
  stampsForReward: integer("stamps_for_reward").notNull().default(10),
  rewardAmount: money("reward_amount").notNull().default("150"),
  ...auditColumns,
});

/** O saldo de selos de cada cliente. So os gatilhos escrevem aqui. */
export const loyaltyCards = pgTable(
  "sales_loyalty_cards",
  {
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    customerId: idRef("customer_id").notNull(),
    stamps: integer("stamps").notNull().default(0),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.customerId] })],
);

/** O livro do cartao: append-only, um lancamento de cada tipo por venda. */
export const loyaltyEntries = pgTable(
  "sales_loyalty_entries",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    customerId: idRef("customer_id").notNull(),
    orderId: idRef("order_id").notNull(),
    kind: varchar("kind", { length: 8 }).notNull(),
    stamps: integer("stamps").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    createdBy: idRef("created_by"),
  },
  (t) => [index("ix_sales_loyalty_entries_cliente").on(t.companyId, t.customerId, t.createdAt)],
);
