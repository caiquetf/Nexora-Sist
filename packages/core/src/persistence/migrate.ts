import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { Database } from "./db.js";

/**
 * Aplicador de migrations.
 *
 * Proprio, e nao o `migrate()` do drizzle-kit, por duas exigencias que o padrao
 * nao atende:
 *
 * 1. Checksum. Uma migration ja aplicada nao pode ser editada - ela e um fato
 *    historico daquela instalacao. Divergencia derruba a partida, em vez de
 *    produzir bancos silenciosamente diferentes entre clientes
 *    (MODULE_SYSTEM.md 7).
 * 2. Trava. Duas instancias subindo juntas nao podem migrar ao mesmo tempo. O
 *    advisory lock serializa, e a segunda encontra o trabalho ja feito.
 */

/** Constante arbitraria e estavel; identifica ESTA trava entre todas do banco. */
const MIGRATION_LOCK_KEY = 8_147_233_901;

export interface MigrationResult {
  readonly applied: string[];
  readonly skipped: string[];
}

/**
 * Uma origem de migrations: o kernel ou um modulo.
 *
 * Cada modulo e dono das proprias tabelas e das proprias migrations
 * (MODULE_SYSTEM.md 7). O `id` prefixa o registro, entao dois modulos podem ter
 * um `0001_initial.sql` sem colidir, e o historico diz de quem e cada arquivo.
 */
export interface MigrationSource {
  /** "kernel" ou o id do modulo. */
  readonly id: string;
  readonly directory: string;
}

async function checksum(content: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(content).digest("hex");
}

/**
 * Migrations presentes no disco que ainda nao foram aplicadas.
 *
 * Somente leitura, entao funciona pelo papel restrito da aplicacao. Serve para
 * a API recusar a partida contra um banco desatualizado, em vez de responder
 * requisicoes com tabela faltando ou coluna antiga.
 */
export async function pendingMigrations(db: Database, directory: string): Promise<string[]> {
  const files = (await readdir(directory)).filter((f) => f.endsWith(".sql")).sort();

  // Banco totalmente vazio nao tem a tabela de controle, e consultar por ela
  // levantaria um erro cru do PostgreSQL em vez da mensagem util. Sem a tabela,
  // a resposta verdadeira e "tudo pendente" - que e exatamente o caso de uma
  // instalacao nova, o mais importante desta verificacao.
  const { rows: exists } = await db.execute<{ present: boolean }>(
    // Sem qualificar o schema: resolve pelo `search_path`, igual ao CREATE
    // TABLE do runMigrations. Fixar "public" faria a verificacao olhar para uma
    // tabela diferente da que o aplicador usa.
    sql`SELECT to_regclass('nexora_migrations') IS NOT NULL AS present`,
  );
  if (!exists[0]?.present) return files;

  const { rows } = await db.execute<{ id: string }>(sql`SELECT id FROM nexora_migrations`);
  const applied = new Set(rows.map((r) => r.id));
  return files.filter((f) => !applied.has(f));
}

export async function runMigrations(db: Database, directory: string): Promise<MigrationResult> {
  await db.execute(sql`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY})`);
  try {
    return await applySource(db, { id: KERNEL_SOURCE, directory });
  } finally {
    await db.execute(sql`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY})`);
  }
}

/** Prefixo de origem do kernel. Migrations antigas foram registradas sem ele. */
export const KERNEL_SOURCE = "kernel";

/**
 * Identificador de uma migration no historico.
 *
 * O kernel mantem o nome puro do arquivo, sem prefixo, para nao invalidar o
 * registro das instalacoes que ja aplicaram estas migrations - reescrever o
 * historico e exatamente o que o checksum existe para impedir.
 */
function qualify(sourceId: string, file: string): string {
  return sourceId === KERNEL_SOURCE ? file : `${sourceId}:${file}`;
}

async function migrationFiles(directory: string): Promise<string[]> {
  return (await readdir(directory)).filter((f) => f.endsWith(".sql")).sort();
}

async function ensureControlTable(db: Database): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS nexora_migrations (
      id          text PRIMARY KEY,
      checksum    text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function appliedIds(db: Database): Promise<Set<string>> {
  const { rows: exists } = await db.execute<{ present: boolean }>(
    sql`SELECT to_regclass('nexora_migrations') IS NOT NULL AS present`,
  );
  if (!exists[0]?.present) return new Set();
  const { rows } = await db.execute<{ id: string }>(sql`SELECT id FROM nexora_migrations`);
  return new Set(rows.map((r) => r.id));
}

/** Aplica uma origem. O chamador ja segura a trava. */
async function applySource(db: Database, source: MigrationSource): Promise<MigrationResult> {
  await ensureControlTable(db);

  const files = await migrationFiles(source.directory);
  const rows = await db.execute<{ id: string; checksum: string }>(
    sql`SELECT id, checksum FROM nexora_migrations`,
  );
  const applied = new Map(rows.rows.map((r) => [r.id, r.checksum]));

  const result: MigrationResult = { applied: [], skipped: [] };

  for (const file of files) {
    const id = qualify(source.id, file);
    const content = await readFile(join(source.directory, file), "utf8");
    const hash = await checksum(content);
    const previous = applied.get(id);

    if (previous !== undefined) {
      if (previous !== hash) {
        throw new Error(
          `A migration ${id} mudou depois de aplicada (checksum divergente). ` +
            `Migration aplicada e um fato historico desta instalacao: crie uma nova ` +
            `em vez de editar esta.`,
        );
      }
      result.skipped.push(id);
      continue;
    }

    // Cada migration na propria transacao: uma que falha nao deixa a anterior
    // pela metade, e o registro entra junto com o efeito.
    await db.transaction(async (tx) => {
      for (const statement of splitStatements(content)) {
        await tx.execute(sql.raw(statement));
      }
      await tx.execute(sql`INSERT INTO nexora_migrations (id, checksum) VALUES (${id}, ${hash})`);
    });
    result.applied.push(id);
  }

  return result;
}

/**
 * Divide o arquivo em comandos.
 *
 * O drizzle-kit separa com `--> statement-breakpoint`. Corpo de funcao em
 * `$$ ... $$` contem ponto e virgula, entao dividir por `;` quebraria a
 * migration de RLS - por isso o marcador explicito, com o arquivo inteiro como
 * comando unico quando ele nao existe.
 */
/**
 * Aplica kernel e modulos, na ordem recebida.
 *
 * A ordem importa e vem de fora: o kernel primeiro, depois os modulos em ordem
 * topologica (`resolveModules`). Um modulo cuja tabela referencia a de outro
 * precisa que a dependencia ja exista.
 *
 * Uma trava so para o conjunto inteiro, e nao uma por origem: duas instancias
 * subindo juntas nao podem intercalar migrations de modulos diferentes.
 */
export async function runAllMigrations(
  db: Database,
  sources: readonly MigrationSource[],
): Promise<MigrationResult> {
  const applied: string[] = [];
  const skipped: string[] = [];

  await db.execute(sql`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY})`);
  try {
    for (const source of sources) {
      const result = await applySource(db, source);
      applied.push(...result.applied);
      skipped.push(...result.skipped);
    }
  } finally {
    await db.execute(sql`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY})`);
  }

  return { applied, skipped };
}

/** Pendentes de todas as origens, sem aplicar nada. */
export async function pendingFromSources(
  db: Database,
  sources: readonly MigrationSource[],
): Promise<string[]> {
  const pending: string[] = [];
  for (const source of sources) {
    const files = await migrationFiles(source.directory);
    const applied = await appliedIds(db);
    pending.push(...files.map((f) => qualify(source.id, f)).filter((id) => !applied.has(id)));
  }
  return pending;
}

function splitStatements(content: string): string[] {
  const parts = content.includes("--> statement-breakpoint")
    ? content.split("--> statement-breakpoint")
    : [content];
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}
