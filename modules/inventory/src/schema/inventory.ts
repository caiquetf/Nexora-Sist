import {
  boolean,
  index,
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
  softDelete,
} from "@nexora/core";

/**
 * Deposito, por FILIAL.
 *
 * Nao por empresa: a loja e o deposito central tem contagens diferentes do
 * mesmo produto, e somar os dois esconde justamente a informacao que faz alguem
 * ir buscar a mercadoria no outro endereco.
 */
export const warehouses = pgTable(
  "inventory_warehouses",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: idRef("branch_id")
      .notNull()
      .references(() => branches.id),
    code: varchar("code", { length: 16 }).notNull(),
    name: text("name").notNull(),
    /** O deposito que a operacao usa quando ninguem escolhe. Um por filial. */
    isDefault: boolean("is_default").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [uniqueIndex("uq_inventory_warehouse_code").on(t.companyId, t.code)],
);

/**
 * O LIVRO: append-only.
 *
 * Nao ha caminho de UPDATE nem de DELETE - o banco recusa os dois. Movimento
 * errado se ESTORNA com outro movimento, que aponta para o original. E o mesmo
 * principio da contabilidade, e existe pela mesma razao: "por que o saldo
 * mudou" precisa ter resposta meses depois, e uma linha corrigida em silencio
 * nao deixa resposta nenhuma.
 */
export const moves = pgTable(
  "inventory_moves",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    warehouseId: idRef("warehouse_id")
      .notNull()
      .references(() => warehouses.id),
    /** Do modulo Cadastros. Ver a nota sobre a chave estrangeira na migration. */
    productId: idRef("product_id").notNull(),
    kind: varchar("kind", { length: 16 }).notNull(),
    /** SEMPRE positiva: o sinal e do tipo. */
    quantity: quantity("quantity").notNull(),
    /** Custo unitario do que ENTRA. Saida consome o custo medio. */
    unitCost: money("unit_cost"),
    origin: varchar("origin", { length: 24 }).notNull().default("manual"),
    /** Documento de origem. Sem FK: o modulo que emitiu pode nem estar instalado. */
    referenceId: idRef("reference_id"),
    reversesId: idRef("reverses_id"),
    notes: text("notes"),
    /** Quando o fato ACONTECEU, que nao e quando foi digitado. */
    occurredAt: instant("occurred_at").notNull(),
    createdAt: instant("created_at").notNull(),
    createdBy: idRef("created_by"),
  },
  (t) => [
    index("ix_inventory_moves_produto").on(t.companyId, t.productId, t.occurredAt),
    index("ix_inventory_moves_deposito").on(t.companyId, t.warehouseId, t.occurredAt),
  ],
);

/**
 * O SALDO: derivado, materializado, e mantido pelo GATILHO do banco.
 *
 * Nenhum caminho da aplicacao escreve aqui. Materializado porque somar o livro
 * a cada consulta custa uma varredura por produto por tela; derivado porque a
 * soma do livro continua sendo a verdade, e `reconciliar()` compara as duas.
 */
export const balances = pgTable(
  "inventory_balances",
  {
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    warehouseId: idRef("warehouse_id")
      .notNull()
      .references(() => warehouses.id),
    productId: idRef("product_id").notNull(),
    quantity: quantity("quantity").notNull(),
    averageCost: money("average_cost").notNull(),
    minimum: quantity("minimum"),
    maximum: quantity("maximum"),
    updatedAt: instant("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.warehouseId, t.productId] })],
);
