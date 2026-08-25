import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { NodePgClient } from "drizzle-orm/node-postgres/session";
import { sql } from "drizzle-orm";
import { Pool } from "pg";
import * as auditSchema from "../audit/schema.js";
import * as identitySchema from "../identity/schema.js";
import * as numberingSchema from "../numbering/schema.js";
import * as tenancySchema from "../tenancy/schema.js";

export const schema = {
  ...tenancySchema,
  ...identitySchema,
  ...auditSchema,
  ...numberingSchema,
};

/**
 * O banco, como o resto do codigo o recebe.
 *
 * A intersecao com `$client` nao e enfeite: e o que o `drizzle()` devolve de
 * fato, e o aplicador de migrations precisa dele para RESERVAR uma conexao -
 * advisory lock e de sessao, e sessao e conexao (ver `migrate.ts`). Sem
 * declara-lo, o tipo esconderia do compilador algo que existe em execucao.
 */
export type Database = NodePgDatabase<typeof schema> & { $client: NodePgClient };
/** Uma transacao tem a mesma superficie do banco, entao um repositorio nao
 *  precisa saber se esta ou nao dentro de uma. */
export type Executor = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * O pool de conexoes.
 *
 * `connectionTimeoutMillis` nao e ajuste de desempenho: e o que transforma um
 * travamento MUDO em erro. Sem ele, `pool.connect()` espera para sempre, e o
 * caminho que esgota o pool - uma consulta que abre a propria transacao sendo
 * chamada de DENTRO de outra, cada uma segurando uma conexao enquanto pede a
 * seguinte - derruba a API inteira sem uma linha de log, sem exceção, sem
 * voltar. Aconteceu nas pontes de Vendas.
 *
 * Com o limite, o mesmo defeito aparece como erro na requisicao que o
 * provocou, com rastro, e as outras continuam sendo atendidas.
 */
export function createPool(connectionString: string, max = 10): Pool {
  return new Pool({ connectionString, max, connectionTimeoutMillis: 10_000 });
}

export function createDatabase(pool: Pool): Database {
  return drizzle(pool, { schema });
}

/**
 * Executa `fn` numa transacao com o escopo da empresa publicado na sessao do
 * PostgreSQL.
 *
 * O `SET LOCAL` alimenta as policies de Row Level Security (ver
 * `0001_kernel.sql`), que sao a SEGUNDA barreira do isolamento multiempresa. A
 * primeira, e a que pega o erro mais cedo, e o `ScopedDb`: ali o escopo e parte
 * do tipo, e uma consulta sem escopo nao compila.
 *
 * Duas barreiras porque elas falham de formas diferentes. O `ScopedDb` protege
 * o codigo que passa por ele; a RLS protege tambem o SQL cru, a migration
 * distraida e o modulo de terceiro.
 */
export async function withTenantTransaction<T>(
  db: Database,
  companyId: string,
  fn: (tx: Executor) => Promise<T>,
  userId?: string,
): Promise<T> {
  return db.transaction(async (tx) => {
    // Parametrizado: `companyId` vem de um token ja verificado, mas interpolar
    // identificador em SQL nunca e um habito que se abre uma excecao.
    await tx.execute(sql`SELECT set_config('app.company_id', ${companyId}, true)`);
    // Alimenta o gatilho que mantem `updated_by` (0005_updated_at_trigger.sql).
    // Ausente, a coluna fica nula - a resposta honesta quando quem escreveu foi
    // o sistema, e nao uma pessoa.
    await tx.execute(sql`SELECT set_config('app.user_id', ${userId ?? ""}, true)`);
    return fn(tx);
  });
}
