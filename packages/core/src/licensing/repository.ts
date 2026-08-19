import { desc, eq, sql } from "drizzle-orm";
import type { Database, Executor } from "../persistence/db.js";
import { generateInstallationCode } from "./installation.js";
import { installation, licenseHistory } from "./schema.js";

/**
 * Persistencia da identidade da instalacao e da licenca ativa.
 *
 * Fora de qualquer escopo de empresa, de proposito: a instalacao e anterior a
 * primeira empresa e a partida precisa le-la antes de existir requisicao.
 */

/** Constante arbitraria e estavel; identifica ESTA trava entre todas do banco. */
const INSTALLATION_LOCK_KEY = 8_147_233_902;

export interface InstallationIdentity {
  readonly id: string;
  readonly code: string;
  readonly licenseEnvelope: string | null;
  readonly licenseAppliedAt: Date | null;
}

/**
 * Le a identidade, criando-a na primeira execucao.
 *
 * A trava de transacao serializa duas instancias subindo juntas: sem ela as
 * duas encontrariam a tabela vazia e cada uma geraria um codigo, e a instalacao
 * nasceria com duas identidades - das quais apenas uma casaria com a licenca que
 * o cliente recebeu. O indice unico do 0009 impediria a segunda linha de
 * qualquer forma, mas a perdedora receberia um erro de chave duplicada na
 * partida em vez de simplesmente encontrar o trabalho ja feito.
 */
export async function ensureInstallation(db: Database): Promise<InstallationIdentity> {
  const existente = await readInstallation(db);
  if (existente) return existente;

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${INSTALLATION_LOCK_KEY})`);

    // Confere de novo DENTRO da trava: a corrida se decide aqui.
    const jaExiste = await readInstallation(tx);
    if (jaExiste) return jaExiste;

    const [criada] = await tx
      .insert(installation)
      .values({ code: generateInstallationCode() })
      .returning();

    return toIdentity(criada!);
  });
}

export async function readInstallation(tx: Executor): Promise<InstallationIdentity | null> {
  const [linha] = await tx.select().from(installation).limit(1);
  return linha ? toIdentity(linha) : null;
}

function toIdentity(row: typeof installation.$inferSelect): InstallationIdentity {
  return {
    id: row.id,
    code: row.code,
    licenseEnvelope: row.licenseEnvelope,
    licenseAppliedAt: row.licenseAppliedAt,
  };
}

/**
 * Grava a licenca ativa e registra a aplicacao no historico.
 *
 * Numa transacao so: uma licenca que passa a valer sem ficar registrada, ou um
 * registro de algo que nao passou a valer, sao os dois igualmente enganosos para
 * quem for auditar depois.
 *
 * O envelope e gravado COMO VEIO. Reserializar o payload mudaria os bytes e
 * invalidaria a assinatura - a licenca deixaria de verificar contra a propria
 * chave que a assinou.
 */
export async function storeLicense(
  db: Database,
  input: {
    readonly envelope: string;
    readonly licenseId: string;
    readonly source: "file" | "api" | "heartbeat";
    readonly appliedBy?: string | undefined;
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    const atual = await readInstallation(tx);
    if (!atual) throw new Error("Identidade da instalacao ausente ao aplicar a licenca.");

    await tx
      .update(installation)
      .set({
        licenseEnvelope: input.envelope,
        licenseAppliedAt: new Date(),
        licenseAppliedBy: input.appliedBy ?? null,
      })
      .where(eq(installation.id, atual.id));

    await tx.insert(licenseHistory).values({
      licenseId: input.licenseId,
      envelope: input.envelope,
      source: input.source,
      appliedBy: input.appliedBy ?? null,
    });
  });
}

/** Historico de aplicacoes, da mais recente para a mais antiga. */
export async function licenseApplications(
  tx: Executor,
  limit = 50,
): Promise<(typeof licenseHistory.$inferSelect)[]> {
  return tx.select().from(licenseHistory).orderBy(desc(licenseHistory.appliedAt)).limit(limit);
}
