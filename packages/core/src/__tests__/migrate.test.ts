import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, createPool, type Database } from "../persistence/db.js";
import { pendingMigrations, runMigrations } from "../persistence/migrate.js";
import { checkRlsStatus } from "../persistence/rls-guard.js";
import {
  ADMIN_DATABASE_URL,
  APP_DATABASE_URL,
  adminDatabase,
  closeTestDatabases,
} from "./support.js";

describe("runner de migrations", () => {
  let db: Database;
  let dir: string;
  let pool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    // Schema proprio para nao colidir com as tabelas do kernel.
    // Uma conexao so: `SET search_path` vale por conexao, e com pool maior a
    // instrucao seguinte poderia sair por outra, fora do schema de teste.
    pool = createPool(ADMIN_DATABASE_URL, 1);
    db = createDatabase(pool);
    await db.execute(sql`CREATE SCHEMA IF NOT EXISTS migtest`);
    await db.execute(sql`SET search_path TO migtest`);
    dir = await mkdtemp(join(tmpdir(), "nexora-mig-"));
  });

  afterAll(async () => {
    await db.execute(sql`DROP SCHEMA IF EXISTS migtest CASCADE`);
    await pool.end();
    await rm(dir, { recursive: true, force: true });
  });

  it("aplica na primeira vez e pula na segunda", async () => {
    await writeFile(join(dir, "0001_a.sql"), "CREATE TABLE migtest.exemplo (id int);");

    const first = await runMigrations(db, dir);
    expect(first.applied).toContain("0001_a.sql");

    const second = await runMigrations(db, dir);
    expect(second.applied).toHaveLength(0);
    expect(second.skipped).toContain("0001_a.sql");
  });

  it("recusa migration editada depois de aplicada", async () => {
    // Migration aplicada e um fato historico da instalacao. Deixar editar
    // produziria bancos silenciosamente diferentes entre clientes na mesma
    // versao - o pior tipo de divergencia para dar suporte.
    await writeFile(join(dir, "0001_a.sql"), "CREATE TABLE migtest.exemplo (id int); -- editada");
    await expect(runMigrations(db, dir)).rejects.toThrow(/checksum divergente/i);
  });

  it("aplica na ordem do nome do arquivo", async () => {
    await writeFile(join(dir, "0001_a.sql"), "CREATE TABLE migtest.exemplo (id int);");
    await writeFile(join(dir, "0003_c.sql"), "CREATE TABLE migtest.c (id int);");
    await writeFile(join(dir, "0002_b.sql"), "CREATE TABLE migtest.b (id int);");

    const result = await runMigrations(db, dir);
    expect(result.applied).toEqual(["0002_b.sql", "0003_c.sql"]);
  });

  it("considera TUDO pendente num banco sem a tabela de controle", async () => {
    // O caso de uma instalacao nova, e o mais importante desta verificacao.
    // Consultar a tabela inexistente levantaria um erro cru do PostgreSQL em
    // vez da mensagem que diz ao operador o que fazer.
    const vazio = createDatabase(createPool(ADMIN_DATABASE_URL, 1));
    await vazio.execute(sql`CREATE SCHEMA IF NOT EXISTS migvazio`);
    await vazio.execute(sql`SET search_path TO migvazio`);
    try {
      const pendentes = await pendingMigrations(vazio, dir);
      expect(pendentes.length).toBeGreaterThan(0);
    } finally {
      await vazio.execute(sql`DROP SCHEMA IF EXISTS migvazio CASCADE`);
    }
  });

  it("lista apenas o que falta depois de aplicar", async () => {
    await runMigrations(db, dir);
    expect(await pendingMigrations(db, dir)).toEqual([]);
  });

  it("nao registra migration cujo SQL falhou", async () => {
    await writeFile(join(dir, "0004_ruim.sql"), "ISTO NAO E SQL;");
    await expect(runMigrations(db, dir)).rejects.toThrow();

    const { rows } = await db.execute<{ count: string }>(
      sql`SELECT count(*)::text AS count FROM migtest.nexora_migrations WHERE id = '0004_ruim.sql'`,
    );
    expect(rows[0]!.count).toBe("0");
  });
});

describe("guarda de Row Level Security", () => {
  beforeAll(adminDatabase);
  afterAll(closeTestDatabases);

  it("reconhece que o superusuario NAO esta sujeito a RLS", async () => {
    // O defeito que este projeto encontrou ao rodar o proprio teste de
    // isolamento: com superusuario as policies existem e nao valem nada.
    const pool = createPool(ADMIN_DATABASE_URL, 1);
    try {
      const status = await checkRlsStatus(createDatabase(pool));
      expect(status.isSuperuser).toBe(true);
      expect(status.enforced).toBe(false);
    } finally {
      await pool.end();
    }
  });

  it("reconhece que o papel da aplicacao ESTA sujeito a RLS", async () => {
    const pool = createPool(APP_DATABASE_URL, 1);
    try {
      const status = await checkRlsStatus(createDatabase(pool));
      expect(status.isSuperuser).toBe(false);
      expect(status.bypassesRls).toBe(false);
      expect(status.enforced).toBe(true);
    } finally {
      await pool.end();
    }
  });
});
