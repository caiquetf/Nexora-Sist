import { z } from "zod";

/**
 * Consulta da trilha de auditoria.
 *
 * A trilha responde "quem fez o que, quando e a partir de onde". E de NEGOCIO,
 * distinta do log tecnico: vai para tabela, nunca e apagada automaticamente, e a
 * retencao e politica do cliente.
 */

const instantSchema = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "data ISO 8601 invalida");

export const listAuditQuerySchema = z
  .object({
    /** Prefixo da acao: `core.user` traz `core.user.create` e `core.user.update`. */
    action: z.string().trim().max(128).optional(),
    entityType: z.string().trim().max(64).optional(),
    entityId: z.string().trim().max(200).optional(),
    userId: z.uuid().optional(),
    outcome: z.enum(["success", "failure"]).optional(),
    from: instantSchema.optional(),
    to: instantSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine((q) => !q.from || !q.to || Date.parse(q.from) <= Date.parse(q.to), {
    message: "o inicio do periodo e posterior ao fim",
    path: ["from"],
  });
export type ListAuditQuery = z.infer<typeof listAuditQuerySchema>;

export interface AuditRecord {
  readonly id: string;
  readonly occurredAt: string;
  readonly action: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly outcome: string;
  /** Quem fez. Nulo quando o ator foi o proprio sistema. */
  readonly userId: string | null;
  readonly userName: string | null;
  readonly userEmail: string | null;
  readonly ipAddress: string | null;
  readonly before: unknown;
  readonly after: unknown;
}

export interface AuditPage {
  readonly items: readonly AuditRecord[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}
