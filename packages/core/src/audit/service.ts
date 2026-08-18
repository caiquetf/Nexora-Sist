import type { Executor } from "../persistence/db.js";
import { auditLog } from "./schema.js";

/** Campos que nunca entram na trilha, em qualquer profundidade do objeto. */
const REDACTED_KEYS = new Set([
  "password",
  "passwordHash",
  "password_hash",
  "senha",
  "token",
  "tokenHash",
  "token_hash",
  "refreshToken",
  "accessToken",
  "secret",
  "privateKey",
  "apiKey",
  "certificate",
  "sessionNonce",
]);

/**
 * Remove valor sensivel antes de gravar.
 *
 * A auditoria e consultavel por gente do cliente com `core.audit.view`, e um
 * "antes/depois" de troca de senha gravaria o hash em texto legivel por todos
 * eles. A chave permanece visivel, com o valor substituido, porque saber QUE a
 * senha mudou e justamente o que a auditoria precisa registrar.
 */
export function redact(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(redact);

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    out[key] = REDACTED_KEYS.has(key) ? "[redigido]" : redact(val);
  }
  return out;
}

export interface AuditEntry {
  readonly companyId?: string | undefined;
  readonly branchId?: string | undefined;
  readonly userId?: string | undefined;
  readonly action: string;
  readonly entityType?: string | undefined;
  readonly entityId?: string | undefined;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly outcome?: "success" | "failure" | undefined;
  readonly ipAddress?: string | undefined;
  readonly userAgent?: string | undefined;
}

/**
 * Grava um evento de auditoria.
 *
 * Recebe o `Executor` de proposito: quem chama passa a MESMA transacao da
 * operacao auditada. Se a operacao voltar atras, o registro volta junto, e a
 * trilha nunca afirma algo que nao aconteceu.
 *
 * Nao ha `try/catch` aqui, tambem de proposito: falha ao auditar derruba a
 * operacao. Executar uma mudanca sem conseguir registra-la e pior do que nao
 * executa-la, num sistema em que a trilha e requisito.
 */
export async function recordAudit(tx: Executor, entry: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    companyId: entry.companyId ?? null,
    branchId: entry.branchId ?? null,
    userId: entry.userId ?? null,
    action: entry.action,
    entityType: entry.entityType ?? null,
    entityId: entry.entityId ?? null,
    before: entry.before === undefined ? null : redact(entry.before),
    after: entry.after === undefined ? null : redact(entry.after),
    outcome: entry.outcome ?? "success",
    ipAddress: entry.ipAddress ?? null,
    userAgent: entry.userAgent ?? null,
  });
}
