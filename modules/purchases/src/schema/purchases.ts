import { boolean, date, index, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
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
 * O documento de compra: cotacao e pedido, com STATUS.
 *
 * Um documento, e nao dois: cotacao e pedido sao o mesmo papel em momentos
 * diferentes da conversa com o fornecedor, e separa-los obrigaria a copiar
 * itens no avanco - e e na copia que os dados divergem.
 *
 * O RECEBIMENTO fica de fora, em `purchase_receipts`, porque a compra chega em
 * remessas: ver a nota no topo da migration 0001.
 */
export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: idRef("branch_id")
      .notNull()
      .references(() => branches.id),
    /** Numero de cotacao: emitido ao nascer. */
    quoteNumber: text("quote_number"),
    /** Numero de PEDIDO: so quando ela vira pedido. Ver a nota na migration. */
    orderNumber: text("order_number"),
    /** Fornecedor, do modulo Cadastros. */
    supplierId: idRef("supplier_id").notNull(),
    buyerId: idRef("buyer_id"),
    status: varchar("status", { length: 20 }).notNull().default("quote"),
    /** Destino previsto. Cada recebimento pode redirecionar a mercadoria. */
    warehouseId: idRef("warehouse_id"),

    /** `"30/60/90"`. Ver `domain/parcelas.ts`. */
    paymentTerms: text("payment_terms"),
    /** Falso na nota ja paga: o recebimento nao emite conta a pagar (purchases:0003). */
    generatePayable: boolean("generate_payable").notNull().default(true),
    expectedAt: date("expected_at"),

    /** PREVISTOS. O que vale para custo e passivo vem do recebimento. */
    itemsTotal: money("items_total").notNull(),
    discount: money("discount").notNull(),
    freight: money("freight").notNull(),
    insurance: money("insurance").notNull(),
    otherCosts: money("other_costs").notNull(),
    total: money("total").notNull(),

    notes: text("notes"),
    issuedAt: instant("issued_at").notNull(),
    orderedAt: instant("ordered_at"),
    closedAt: instant("closed_at"),
    ...auditColumns,
  },
  (t) => [
    // Com a FILIAL: a numeracao e por filial, e sem ela a segunda filial
    // colidiria na primeira emissao (migration 0002).
    uniqueIndex("uq_purchase_order_numero").on(t.companyId, t.branchId, t.orderNumber),
    index("ix_purchase_orders_fornecedor").on(t.companyId, t.supplierId, t.issuedAt),
    index("ix_purchase_orders_status").on(t.companyId, t.status, t.issuedAt),
  ],
);

/**
 * O item pedido, com o PRECO NEGOCIADO.
 *
 * `receivedQuantity` e mantida pelo GATILHO e recalculada do zero a cada
 * recebimento (migration 0001). A aplicacao nunca a escreve: um segundo caminho
 * de escrita que esquecesse de somar faria este numero divergir das linhas de
 * recebimento, e ninguem saberia qual dos dois esta certo.
 */
export const purchaseOrderItems = pgTable(
  "purchase_order_items",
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
    /** Somente leitura pela aplicacao. Quem mantem e o gatilho. */
    receivedQuantity: quantity("received_quantity").notNull(),
    ...auditColumns,
  },
  (t) => [index("ix_purchase_order_items_pedido").on(t.companyId, t.orderId)],
);

/** As transicoes de status, uma linha por mudanca. Existe para a TELA. */
export const purchaseOrderEvents = pgTable(
  "purchase_order_events",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    orderId: idRef("order_id").notNull(),
    fromStatus: varchar("from_status", { length: 20 }),
    toStatus: varchar("to_status", { length: 20 }).notNull(),
    reason: text("reason"),
    occurredAt: instant("occurred_at").notNull(),
    createdBy: idRef("created_by"),
  },
  (t) => [index("ix_purchase_order_events_pedido").on(t.companyId, t.orderId, t.occurredAt)],
);

/**
 * Uma remessa que chegou.
 *
 * Frete, seguro e despesa aqui sao os REAIS - o que a nota do fornecedor
 * cobrou -, e sao eles que entram no custo da mercadoria e no titulo a pagar.
 * Os do pedido sao previsao.
 */
export const purchaseReceipts = pgTable(
  "purchase_receipts",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    orderId: idRef("order_id").notNull(),
    branchId: idRef("branch_id").notNull(),
    warehouseId: idRef("warehouse_id").notNull(),
    receiptNumber: text("receipt_number").notNull(),
    /** O numero da nota do fornecedor, digitado do papel ate a Fase 11. */
    supplierDocument: text("supplier_document"),
    /** Chave de acesso da NF-e, unica por empresa (purchases:0003). */
    invoiceKey: varchar("invoice_key", { length: 44 }),
    receivedAt: instant("received_at").notNull(),

    freight: money("freight").notNull(),
    insurance: money("insurance").notNull(),
    otherCosts: money("other_costs").notNull(),
    discount: money("discount").notNull(),
    itemsTotal: money("items_total").notNull(),
    total: money("total").notNull(),

    /** Quando a mercadoria entrou no livro. `null` = registrada e nao aplicada. */
    stockAppliedAt: instant("stock_applied_at"),

    notes: text("notes"),
    ...auditColumns,
  },
  (t) => [
    uniqueIndex("uq_purchase_receipt_numero").on(t.companyId, t.branchId, t.receiptNumber),
    index("ix_purchase_receipts_pedido").on(t.companyId, t.orderId, t.receivedAt),
  ],
);

/**
 * A linha recebida, com o custo de AQUISICAO ja rateado.
 *
 * `unitCost` e a mercadoria mais a parte que coube a esta linha do frete, do
 * seguro e da despesa, menos a do desconto. Guardado, e nao recalculado na
 * leitura: o rateio depende das outras linhas da MESMA remessa, e refaze-lo
 * depois reescreveria o custo de um estoque que ja pode ter sido consumido.
 *
 * A tabela e IMUTAVEL - o gatilho barra UPDATE e DELETE (migration 0001).
 */
export const purchaseReceiptItems = pgTable(
  "purchase_receipt_items",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    receiptId: idRef("receipt_id").notNull(),
    /** Repetido do cabecalho: e o que a chave composta usa para provar o vinculo. */
    orderId: idRef("order_id").notNull(),
    orderItemId: idRef("order_item_id").notNull(),
    productId: idRef("product_id").notNull(),
    quantity: quantity("quantity").notNull(),
    unitCost: money("unit_cost").notNull(),
    totalCost: money("total_cost").notNull(),
    ...auditColumns,
  },
  (t) => [
    index("ix_purchase_receipt_items_recebimento").on(t.companyId, t.receiptId),
    index("ix_purchase_receipt_items_item").on(t.companyId, t.orderItemId),
  ],
);

/**
 * O codigo do produto na nota de cada fornecedor, ligado ao produto da loja
 * (purchases:0003). Lembrado na entrada por nota, para o proximo XML do mesmo
 * fornecedor chegar com o item reconhecido.
 */
export const purchaseSupplierItems = pgTable(
  "purchase_supplier_items",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    supplierId: idRef("supplier_id").notNull(),
    supplierCode: varchar("supplier_code", { length: 60 }).notNull(),
    productId: idRef("product_id").notNull(),
    ...auditColumns,
  },
  (t) => [uniqueIndex("uq_purchase_supplier_item").on(t.companyId, t.supplierId, t.supplierCode)],
);
