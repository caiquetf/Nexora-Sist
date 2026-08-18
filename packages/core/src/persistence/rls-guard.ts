import { sql } from "drizzle-orm";
import type { Database } from "./db.js";

export interface RlsStatus {
  readonly role: string;
  readonly isSuperuser: boolean;
  readonly bypassesRls: boolean;
  readonly enforced: boolean;
}

/**
 * O papel conectado esta sujeito a Row Level Security?
 *
 * Superusuario e papel com BYPASSRLS ignoram TODA policy, silenciosamente. Um
 * instalador que aponte a aplicacao para o superusuario do banco desliga o
 * isolamento de segunda camada sem uma linha de erro - o defeito exato que este
 * projeto encontrou ao escrever o proprio teste de isolamento.
 */
export async function checkRlsStatus(db: Database): Promise<RlsStatus> {
  const { rows } = await db.execute<{
    role: string;
    is_superuser: boolean;
    bypasses_rls: boolean;
  }>(sql`
    SELECT rolname AS role, rolsuper AS is_superuser, rolbypassrls AS bypasses_rls
    FROM pg_roles WHERE rolname = current_user
  `);
  const row = rows[0];
  if (!row) throw new Error("Nao foi possivel identificar o papel conectado no PostgreSQL.");

  return {
    role: row.role,
    isSuperuser: row.is_superuser,
    bypassesRls: row.bypasses_rls,
    enforced: !row.is_superuser && !row.bypasses_rls,
  };
}

/**
 * Recusa a partida quando a RLS nao seria aplicada.
 *
 * Falha alto e cedo, em vez de virar uma promessa de seguranca que so seria
 * desmentida numa auditoria - ou num incidente. Em desenvolvimento avisa e
 * segue, para nao travar quem esta rodando contra um Postgres local qualquer.
 */
export async function assertRlsEnforceable(
  db: Database,
  { production, warn }: { production: boolean; warn: (message: string) => void },
): Promise<RlsStatus> {
  const status = await checkRlsStatus(db);
  if (status.enforced) return status;

  const reason = status.isSuperuser ? "e superusuario" : "tem BYPASSRLS";
  const message =
    `O papel "${status.role}" ${reason}, entao o PostgreSQL ignora as policies de ` +
    `Row Level Security e o isolamento multiempresa fica sem a segunda barreira. ` +
    `Aponte DATABASE_URL para o papel nexora_app (ver database/scripts/bootstrap-roles.sql).`;

  if (production) throw new Error(message);
  warn(message);
  return status;
}
