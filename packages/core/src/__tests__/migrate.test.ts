import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, createPool, type Database } from "../persistence/db.js";
import { pendingFromSources, runAllMigrations, runMigrations } from "../persistence/migrate.js";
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
      const pendentes = await pendingFromSources(vazio, [{ id: "kernel", directory: dir }]);
      expect(pendentes.length).toBeGreaterThan(0);
    } finally {
      await vazio.execute(sql`DROP SCHEMA IF EXISTS migvazio CASCADE`);
    }
  });

  it("lista apenas o que falta depois de aplicar", async () => {
    await runMigrations(db, dir);
    expect(await pendingFromSources(db, [{ id: "kernel", directory: dir }])).toEqual([]);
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

describe("migrations de multiplas origens", () => {
  let db: Database;
  let kernel: string;
  let modulo: string;
  let pool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    pool = createPool(ADMIN_DATABASE_URL, 1);
    db = createDatabase(pool);
    await db.execute(sql`CREATE SCHEMA IF NOT EXISTS multitest`);
    await db.execute(sql`SET search_path TO multitest`);
    kernel = await mkdtemp(join(tmpdir(), "nexora-kernel-"));
    modulo = await mkdtemp(join(tmpdir(), "nexora-mod-"));
  });

  afterAll(async () => {
    await db.execute(sql`DROP SCHEMA IF EXISTS multitest CASCADE`);
    await pool.end();
    await rm(kernel, { recursive: true, force: true });
    await rm(modulo, { recursive: true, force: true });
  });

  it("aplica o kernel primeiro e o modulo depois, prefixando o registro", async () => {
    // O prefixo permite que dois modulos tenham um 0001_initial.sql sem colidir,
    // e faz o historico dizer de quem e cada arquivo.
    await writeFile(
      join(kernel, "0001_base.sql"),
      "CREATE TABLE multitest.base (id int PRIMARY KEY);",
    );
    await writeFile(
      join(modulo, "0001_initial.sql"),
      "CREATE TABLE multitest.vendas (id int PRIMARY KEY, base_id int REFERENCES multitest.base(id));",
    );

    const resultado = await runAllMigrations(db, [
      { id: "kernel", directory: kernel },
      { id: "vendas", directory: modulo },
    ]);

    expect(resultado.applied).toEqual(["0001_base.sql", "vendas:0001_initial.sql"]);
  });

  it("nao reaplica na segunda passada", async () => {
    const resultado = await runAllMigrations(db, [
      { id: "kernel", directory: kernel },
      { id: "vendas", directory: modulo },
    ]);
    expect(resultado.applied).toEqual([]);
    expect(resultado.skipped).toContain("vendas:0001_initial.sql");
  });

  it("lista as pendencias de todas as origens", async () => {
    await writeFile(join(modulo, "0002_extra.sql"), "CREATE TABLE multitest.extra (id int);");
    const pendentes = await pendingFromSources(db, [
      { id: "kernel", directory: kernel },
      { id: "vendas", directory: modulo },
    ]);
    expect(pendentes).toEqual(["vendas:0002_extra.sql"]);
  });

  it("dois modulos podem ter o MESMO nome de arquivo sem colidir", async () => {
    const outro = await mkdtemp(join(tmpdir(), "nexora-mod2-"));
    try {
      await writeFile(join(outro, "0001_initial.sql"), "CREATE TABLE multitest.estoque (id int);");
      const resultado = await runAllMigrations(db, [{ id: "estoque", directory: outro }]);
      expect(resultado.applied).toEqual(["estoque:0001_initial.sql"]);
    } finally {
      await rm(outro, { recursive: true, force: true });
    }
  });
});
