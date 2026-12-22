import {
  boolean,
  date,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  varchar,
} from "drizzle-orm/pg-core";
import { auditColumns, companies, idRef, instant, money, primaryId } from "@nexora/core";

/** As opcoes de venda. Ver a migration 0001 para o porque de cada coluna. */
export const plans = pgTable("central_plans", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  name: text("name").notNull(),
  edition: varchar("edition", { length: 16 }).notNull(),
  billingModel: varchar("billing_model", { length: 16 }).notNull(),
  modules: text("modules").array().notNull(),
  maxUsers: integer("max_users"),
  maxBranches: integer("max_branches"),
  maxCompanies: integer("max_companies"),
  price: money("price").notNull(),
  termMonths: smallint("term_months").notNull(),
  graceDays: smallint("grace_days").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  ...auditColumns,
});

export const clients = pgTable("central_clients", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  name: text("name").notNull(),
  document: text("document").notNull(),
  phone: text("phone"),
  email: text("email"),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  ...auditColumns,
});

export const installations = pgTable("central_installations", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  clientId: idRef("client_id").notNull(),
  code: varchar("code", { length: 18 }).notNull(),
  label: text("label"),
  planId: idRef("plan_id"),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  ...auditColumns,
});

/**
 * O livro de licencas emitidas. Append-only.
 *
 * As colunas depois de `payload` sao preenchidas pelo GATILHO a partir do
 * payload, e por isso aparecem aqui sem `notNull`: a aplicacao nao as escreve,
 * e o insert passa so `envelope` e `payload`.
 */
export const licenses = pgTable("central_licenses", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  installationId: idRef("installation_id").notNull(),
  planId: idRef("plan_id"),
  envelope: text("envelope").notNull(),
  payload: jsonb("payload").notNull(),
  licenseId: text("license_id"),
  edition: varchar("edition", { length: 16 }),
  billingModel: varchar("billing_model", { length: 16 }),
  modules: text("modules").array(),
  validUntil: instant("valid_until"),
  perpetualSince: instant("perpetual_since"),
  maintenanceUntil: instant("maintenance_until"),
  issuedAt: instant("issued_at"),
  createdAt: instant("created_at").notNull().defaultNow(),
  createdBy: idRef("created_by"),
});

export const charges = pgTable("central_charges", {
  id: primaryId(),
  companyId: idRef("company_id")
    .notNull()
    .references(() => companies.id),
  clientId: idRef("client_id").notNull(),
  installationId: idRef("installation_id"),
  description: text("description").notNull(),
  amount: money("amount").notNull(),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  paidOn: date("paid_on", { mode: "string" }),
  paidAmount: money("paid_amount"),
  paymentMethod: varchar("payment_method", { length: 16 }),
  canceledAt: instant("canceled_at"),
  cancelReason: text("cancel_reason"),
  notes: text("notes"),
  ...auditColumns,
});
