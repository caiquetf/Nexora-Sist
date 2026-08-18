/**
 * Aplicador de migrations, executado como processo proprio.
 *
 *   node dist/migrate.js
 *
 * Separado da API de proposito. A aplicacao conecta pelo papel restrito, que so
 * tem DML - assim um defeito nela nao consegue alterar estrutura nem desligar
 * policy. Migration e DDL e precisa do papel dono, entao roda antes, uma vez,
 * por um processo que termina.
 *
 * No compose de producao e um servico one-shot do qual a API depende, para que
 * ela nunca suba contra um banco desatualizado.
 */
import { createDatabase, createPool, runMigrations } from "@nexora/core";
import { migrationsDirectory } from "./config/paths";
import { loadMigrationEnv } from "./config/env";

async function main(): Promise<void> {
  const env = loadMigrationEnv();
  const directory = migrationsDirectory();
  const pool = createPool(env.MIGRATION_DATABASE_URL, 2);

  try {
    const result = await runMigrations(createDatabase(pool), directory);
    if (result.applied.length === 0) {
      console.log(`Banco ja atualizado (${result.skipped.length} migrations aplicadas antes).`);
    } else {
      console.log(`Aplicadas ${result.applied.length} migrations:`);
      for (const name of result.applied) console.log(`  - ${name}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Falha ao aplicar migrations:", error instanceof Error ? error.message : error);
  // Sai com erro para o orquestrador nao seguir para a API com o banco a meio
  // caminho.
  process.exit(1);
});
