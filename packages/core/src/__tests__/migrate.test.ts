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

/**
 * Pool cujo `search_path` vale para TODA conexao que ele abrir.
 *
 * A versao anterior fazia `SET search_path` por `db.execute` num pool de uma
 * conexao, contando que fosse sempre a mesma. Nao e: o `SET` vale para a sessao,
 * e o pool devolve a conexao ao terminar a consulta - fechada por tempo de
 * inatividade, a proxima nasce com `search_path` padrao e as migrations passam a
 * escrever no schema errado. A opcao na URL vai no handshake de cada conexao,
 * entao o pool pode ter o tamanho que quiser.
 */
function schemaPool(schema: string): ReturnType<typeof createPool> {
  const url = new URL(ADMIN_DATABASE_URL);
  url.searchParams.set("options", `-csearch_path=${schema}`);
  // Mais de uma conexao de proposito: e o que torna o caso da trava de
  // migration um teste de verdade (ver "solta a trava ao terminar").
  return createPool(url.toString(), 4);
}

async function comAdmin(statement: string): Promise<void> {
  const pool = createPool(ADMIN_DATABASE_URL, 1);
  try {
    await createDatabase(pool).execute(sql.raw(statement));
  } finally {
    await pool.end();
  }
}

describe("runner de migrations", () => {
  let db: Database;
  let dir: string;
  let pool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    // Schema proprio para nao colidir com as tabelas do kernel.
    await comAdmin("CREATE SCHEMA IF NOT EXISTS migtest");
    pool = schemaPool("migtest");
    db = createDatabase(pool);
    dir = await mkdtemp(join(tmpdir(), "nexora-mig-"));
  });

  afterAll(async () => {
    await pool.end();
    await comAdmin("DROP SCHEMA IF EXISTS migtest CASCADE");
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
    await comAdmin("CREATE SCHEMA IF NOT EXISTS migvazio");
    const vazioPool = schemaPool("migvazio");
    try {
      const pendentes = await pendingFromSources(createDatabase(vazioPool), [
        { id: "kernel", directory: dir },
      ]);
      expect(pendentes.length).toBeGreaterThan(0);
    } finally {
      await vazioPool.end();
      await comAdmin("DROP SCHEMA IF EXISTS migvazio CASCADE");
    }
  });

  it("lista apenas o que falta depois de aplicar", async () => {
    await runMigrations(db, dir);
    expect(await pendingFromSources(db, [{ id: "kernel", directory: dir }])).toEqual([]);
  });

  it("aplica a migration na MESMA sessao que segura a trava", async () => {
    // O invariante que a trava depende de ter, e que faltava.
    //
    // `pg_advisory_lock` e de SESSAO, e uma sessao no PostgreSQL e UMA conexao.
    // Pedir a trava por um pool nao escolhe conexao: pede uma, usa, devolve. Se
    // o SQL da migration sair por outra conexao, a trava nao esta protegendo o
    // trabalho; se o `pg_advisory_unlock` sair por uma terceira, ele destrava
    // uma trava que aquela sessao nao tem - o que NAO levanta erro, apenas
    // devolve `false` com um WARNING - e a trava original fica pendurada na
    // conexao que a pediu, ate ela morrer. A proxima atualizacao que tentar
    // migrar espera por ela para sempre.
    //
    // Este caso e verificado de dentro do proprio SQL, e nao pelo sintoma: hoje
    // o node-postgres devolve preferencialmente a conexao usada por ultimo, o
    // que fazia a versao errada funcionar por acidente na maior parte das
    // execucoes. Depender desse detalhe do pool e o defeito; o teste afirma a
    // exigencia diretamente, entao ele reprova qualquer versao futura que volte
    // a espalhar o trabalho por conexoes.
    await writeFile(
      join(dir, "0005_na_sessao_da_trava.sql"),
      `DO $$
       BEGIN
         IF NOT EXISTS (
           SELECT 1 FROM pg_locks
           WHERE locktype = 'advisory' AND pid = pg_backend_pid()
         ) THEN
           RAISE EXCEPTION 'migration rodando fora da sessao que segura a trava';
         END IF;
       END $$;`,
    );

    const resultado = await runMigrations(db, dir);
    expect(resultado.applied).toContain("0005_na_sessao_da_trava.sql");
  });

  it("duas migrations simultaneas nao deixam a trava pendurada", async () => {
    // O cenario real que a trava existe para resolver: duas instancias da API
    // subindo juntas. As duas terminam, e nenhuma trava sobra no banco.
    const outroA = await mkdtemp(join(tmpdir(), "nexora-par-a-"));
    const outroB = await mkdtemp(join(tmpdir(), "nexora-par-b-"));
    try {
      await writeFile(join(outroA, "0001_par_a.sql"), "CREATE TABLE migtest.par_a (id int);");
      await writeFile(join(outroB, "0001_par_b.sql"), "CREATE TABLE migtest.par_b (id int);");

      await Promise.all([runMigrations(db, outroA), runMigrations(db, outroB)]);

      const { rows } = await db.execute<{ n: string }>(sql`
        SELECT count(*)::text AS n
        FROM pg_locks
        WHERE locktype = 'advisory'
          AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
      `);
      expect(rows[0]!.n).toBe("0");
    } finally {
      await rm(outroA, { recursive: true, force: true });
      await rm(outroB, { recursive: true, force: true });
    }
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
    await comAdmin("CREATE SCHEMA IF NOT EXISTS multitest");
    pool = schemaPool("multitest");
    db = createDatabase(pool);
    kernel = await mkdtemp(join(tmpdir(), "nexora-kernel-"));
    modulo = await mkdtemp(join(tmpdir(), "nexora-mod-"));
  });

  afterAll(async () => {
    await pool.end();
    await comAdmin("DROP SCHEMA IF EXISTS multitest CASCADE");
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
