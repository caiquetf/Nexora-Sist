import { index, jsonb, pgTable, text, varchar } from "drizzle-orm/pg-core";
import { idRef, instant, primaryId } from "../persistence/columns.js";

/**
 * Trilha de auditoria de NEGOCIO - distinta do log tecnico (ARCHITECTURE.md 8).
 *
 * Escrita na MESMA transacao da operacao auditada: se a operacao efetivou, o
 * registro existe; se a transacao voltou, nao ha registro de algo que nunca
 * aconteceu. Auditoria em log assincrono perde exatamente os eventos que mais
 * importam, porque incidente e queda costumam vir juntos.
 *
 * Nunca e apagada automaticamente. A retencao e politica do cliente.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: primaryId(),
    companyId: idRef("company_id"),
    branchId: idRef("branch_id"),
    /** Nulo apenas quando o ator e o proprio sistema (rotina agendada). */
    userId: idRef("user_id"),
    /** Ex.: "user.login", "sales.order.cancel", "settings.update". */
    action: varchar("action", { length: 128 }).notNull(),
    /** Tipo e identificador da entidade afetada. */
    entityType: varchar("entity_type", { length: 64 }),
    entityId: text("entity_id"),
    /** Estado antes e depois, ja sem campo sensivel (ver redact()). */
    before: jsonb("before"),
    after: jsonb("after"),
    outcome: varchar("outcome", { length: 16 }).notNull().default("success"),
    ipAddress: varchar("ip_address", { length: 64 }),
    userAgent: text("user_agent"),
    occurredAt: instant("occurred_at").notNull().defaultNow(),
  },
  (t) => [
    index("ix_audit_company_time").on(t.companyId, t.occurredAt),
    index("ix_audit_entity").on(t.entityType, t.entityId),
    index("ix_audit_user").on(t.userId),
    index("ix_audit_action").on(t.action),
  ],
);
