import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { sql } from "drizzle-orm";
import {
  createDatabase,
  createPool,
  runAllMigrations,
  type Database,
  type MigrationSource,
} from "@nexora/core";

/**
 * Banco proprio para os testes do modulo.
 *
 * Proprio, e nao o `nexora_test` do kernel, por uma razao de honestidade do
 * teste: o banco do kernel tem so as migrations do kernel, e uma verificacao de
 * RLS que rodasse la enxergaria as tabelas do modulo apenas se este pacote
 * tivesse rodado antes - passando ou nao dependendo da ORDEM. Verificacao que
 * depende da ordem de execucao da a pior das garantias: a de que parece
 * verificar.
 *
 * Aqui o banco nasce, recebe kernel + Cadastros + Loja, e morre no fim.
 */

const aqui = dirname(fileURLToPath(import.meta.url));

export const MIGRATIONS_DO_KERNEL = join(aqui, "../../../../database/migrations");
export const MIGRATIONS_DO_MODULO = join(aqui, "../migrations");
/**
 * As de Cadastros entram tambem, e nao por conveniencia.
 *
 * A regra tributaria pode apontar para um PRODUTO, com chave composta por
 * empresa. Um banco de teste sem `registry_products` nao seria uma versao
 * simplificada da producao: seria uma versao onde a chave que amarra a regra a
 * empresa - o defeito 1 do CLAUDE.md - simplesmente nao existe, e o caso que a
 * verifica passaria por nao ter o que verificar.
 */
export const MIGRATIONS_DO_CADASTRO = join(aqui, "../../../registry/src/migrations");
export const MIGRATIONS_DO_ESTOQUE = join(aqui, "../../../inventory/src/migrations");
export const MIGRATIONS_DE_VENDAS = join(aqui, "../../../sales/src/migrations");

/**
 * Kernel, Cadastros, Estoque, Vendas e Loja - nesta ordem, e as tres do meio
 * nao sao conveniencia.
 *
 * A loja aponta para produto, deposito e VENDA por chave composta com a
 * empresa. Um banco de teste sem essas tabelas nao seria uma versao
 * simplificada da producao: seria uma versao onde as chaves que amarram tudo a
 * empresa - o defeito 1 do CLAUDE.md - simplesmente nao existem, e os casos que
 * as verificam passariam por nao ter o que verificar.
 */
export const ORIGENS: MigrationSource[] = [
  { id: "kernel", directory: MIGRATIONS_DO_KERNEL },
  { id: "registry", directory: MIGRATIONS_DO_CADASTRO },
  { id: "inventory", directory: MIGRATIONS_DO_ESTOQUE },
  { id: "sales", directory: MIGRATIONS_DE_VENDAS },
  { id: "ecommerce", directory: MIGRATIONS_DO_MODULO },
];

const ADMIN_URL =
  process.env.TEST_ADMIN_DATABASE_URL ?? "postgresql://nexora@127.0.0.1:5432/nexora_test";
const APP_URL =
  process.env.TEST_APP_DATABASE_URL ?? "postgresql://nexora_app@127.0.0.1:5432/nexora_test";

const NOME = process.env.TEST_ECOMMERCE_DATABASE ?? "nexora_ecommerce_test";

function comBanco(url: string, banco: string): string {
  const u = new URL(url);
  u.pathname = `/${banco}`;
  return u.toString();
}

/** O papel da aplicacao, lido da propria URL: local e CI usam nomes diferentes. */
function papelDaAplicacao(): string {
  return decodeURIComponent(new URL(APP_URL).username) || "nexora_app";
}

let admin: { db: Database; fechar: () => Promise<void> } | null = null;
let app: { db: Database; fechar: () => Promise<void> } | null = null;

/**
 * Cria o banco do zero e aplica kernel + modulo.
 *
 * As concessoes ao papel da aplicacao sao explicitas porque `ALTER DEFAULT
 * PRIVILEGES` vale por BANCO: um banco recem-criado nao herda as do
 * `nexora_test`, e sem elas o papel restrito nem consegue ler - o que faria os
 * casos de isolamento "passarem" por falta de permissao, e nao por RLS.
 */
export async function prepararBanco(): Promise<void> {
  if (admin) return;

  const manutencao = createPool(comBanco(ADMIN_URL, "postgres"), 1);
  const dbManutencao = createDatabase(manutencao);
  try {
    await dbManutencao.execute(sql.raw(`DROP DATABASE IF EXISTS "${NOME}"`));
    await dbManutencao.execute(sql.raw(`CREATE DATABASE "${NOME}"`));
  } finally {
    await manutencao.end();
  }

  const poolAdmin = createPool(comBanco(ADMIN_URL, NOME), 5);
  const dbAdmin = createDatabase(poolAdmin);
  await runAllMigrations(dbAdmin, ORIGENS);

  const papel = papelDaAplicacao();
  await dbAdmin.execute(sql.raw(`GRANT USAGE ON SCHEMA public TO "${papel}"`));
  await dbAdmin.execute(
    sql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${papel}"`),
  );
  await dbAdmin.execute(
    sql.raw(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${papel}"`),
  );

  admin = { db: dbAdmin, fechar: () => poolAdmin.end() };
}

/** Conexao do DONO: prepara o cenario sem a RLS atrapalhar o seed. */
export async function bancoAdmin(): Promise<Database> {
  await prepararBanco();
  return admin!.db;
}

/**
 * Conexao da APLICACAO: `NOSUPERUSER`, `NOBYPASSRLS`.
 *
 * E sobre esta que a policy age. Testar isolamento com o superusuario nao
 * testaria nada - ele ignora toda policy em silencio.
 */
export async function bancoApp(): Promise<Database> {
  await prepararBanco();
  if (app) return app.db;
  const pool = createPool(comBanco(APP_URL, NOME), 5);
  app = { db: createDatabase(pool), fechar: () => pool.end() };
  return app.db;
}

/**
 * A URL do papel da aplicacao, para quem precisa de CONEXOES SEPARADAS.
 *
 * O teste de concorrencia abre varias: duas transacoes na mesma conexao apenas
 * se enfileiram, e o que precisa ser exercitado e o bloqueio de linha do
 * PostgreSQL entre conexoes diferentes - que e o que acontece quando duas
 * pessoas lancam ao mesmo tempo.
 */
export function urlDoApp(): string {
  return comBanco(APP_URL, NOME);
}

export async function fecharBancos(): Promise<void> {
  await app?.fechar();
  await admin?.fechar();
  app = null;
  admin = null;
}

/** Limpa o dado entre casos, preservando o schema e o historico de migrations. */
export async function limparTudo(db: Database): Promise<void> {
  const { rows } = await db.execute<{ tabela: string }>(sql`
    SELECT tablename AS tabela
    FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> 'nexora_migrations'
  `);
  if (rows.length === 0) return;
  const lista = rows.map((r) => `"${r.tabela}"`).join(", ");
  await db.execute(sql.raw(`TRUNCATE ${lista} RESTART IDENTITY CASCADE`));
}
