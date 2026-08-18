import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { sql } from "drizzle-orm";
import { createDatabase, createPool, type Database } from "../persistence/db.js";
import { runMigrations } from "../persistence/migrate.js";

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = join(here, "../../../../database/migrations");

/**
 * Duas conexoes, com papeis diferentes - refletindo a producao.
 *
 * `admin`  dono do schema: roda migrations e limpa entre testes.
 * `app`    o papel da aplicacao: NOSUPERUSER e NOBYPASSRLS, entao esta sujeito
 *          as policies. Testar RLS com o superusuario nao testaria nada: ele
 *          ignora toda policy silenciosamente (ver rls-guard.ts).
 */
export const ADMIN_DATABASE_URL =
  process.env.TEST_ADMIN_DATABASE_URL ?? "postgresql://nexora@127.0.0.1:5432/nexora_test";
export const APP_DATABASE_URL =
  process.env.TEST_APP_DATABASE_URL ?? "postgresql://nexora_app@127.0.0.1:5432/nexora_test";

let admin: { db: Database; close: () => Promise<void> } | null = null;
let app: { db: Database; close: () => Promise<void> } | null = null;

/** Conexao de administracao, com as migrations ja aplicadas. */
export async function adminDatabase(): Promise<Database> {
  if (admin) return admin.db;
  const pool = createPool(ADMIN_DATABASE_URL, 5);
  const db = createDatabase(pool);
  await runMigrations(db, MIGRATIONS_DIR);
  admin = { db, close: () => pool.end() };
  return db;
}

/** Conexao da aplicacao, sujeita a RLS. */
export async function appDatabase(): Promise<Database> {
  await adminDatabase(); // garante schema
  if (app) return app.db;
  const pool = createPool(APP_DATABASE_URL, 5);
  const db = createDatabase(pool);
  app = { db, close: () => pool.end() };
  return db;
}

export async function closeTestDatabases(): Promise<void> {
  await admin?.close();
  await app?.close();
  admin = null;
  app = null;
}

/** Limpa as tabelas do kernel entre testes. Exige o papel dono. */
export async function truncateAll(db: Database): Promise<void> {
  await db.execute(sql`
    TRUNCATE TABLE
      audit_log, document_sequences, settings,
      password_reset_tokens, refresh_tokens,
      user_branch_access, user_company_access,
      branches, users, companies
    RESTART IDENTITY CASCADE
  `);
}
