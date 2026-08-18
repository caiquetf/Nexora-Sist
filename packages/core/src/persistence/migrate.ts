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
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS nexora_migrations (
      id          text PRIMARY KEY,
      checksum    text NOT NULL,
      applied_at  timestamptz NOT NULL DEFAULT now()
    )
  `);

  await db.execute(sql`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY})`);
  try {
    const files = (await readdir(directory)).filter((f) => f.endsWith(".sql")).sort();
    const rows = await db.execute<{ id: string; checksum: string }>(
      sql`SELECT id, checksum FROM nexora_migrations`,
    );
    const applied = new Map(rows.rows.map((r) => [r.id, r.checksum]));

    const result: MigrationResult = { applied: [], skipped: [] };

    for (const file of files) {
      const content = await readFile(join(directory, file), "utf8");
      const hash = await checksum(content);
      const previous = applied.get(file);

      if (previous !== undefined) {
        if (previous !== hash) {
          throw new Error(
            `A migration ${file} mudou depois de aplicada (checksum divergente). ` +
              `Migration aplicada e um fato historico desta instalacao: crie uma nova ` +
              `em vez de editar esta.`,
          );
        }
        result.skipped.push(file);
        continue;
      }

      // Cada migration na propria transacao: uma que falha nao deixa a anterior
      // pela metade, e o registro entra junto com o efeito.
      await db.transaction(async (tx) => {
        for (const statement of splitStatements(content)) {
          await tx.execute(sql.raw(statement));
        }
        await tx.execute(
          sql`INSERT INTO nexora_migrations (id, checksum) VALUES (${file}, ${hash})`,
        );
      });
      result.applied.push(file);
    }

    return result;
  } finally {
    await db.execute(sql`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY})`);
  }
}

/**
 * Divide o arquivo em comandos.
 *
 * O drizzle-kit separa com `--> statement-breakpoint`. Corpo de funcao em
 * `$$ ... $$` contem ponto e virgula, entao dividir por `;` quebraria a
 * migration de RLS - por isso o marcador explicito, com o arquivo inteiro como
 * comando unico quando ele nao existe.
 */
function splitStatements(content: string): string[] {
  const parts = content.includes("--> statement-breakpoint")
    ? content.split("--> statement-breakpoint")
    : [content];
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}
