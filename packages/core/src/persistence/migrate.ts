import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { schema, type Database } from "./db.js";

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
 * Segura a trava de migration numa conexao RESERVADA e roda `fn` por ela.
 *
 * `pg_advisory_lock` e de SESSAO, e uma sessao no PostgreSQL e uma conexao. Um
 * `db.execute` sobre um pool nao escolhe a conexao: pede uma, usa, devolve. Foi
 * o defeito daqui - a trava era pedida numa conexao, as migrations rodavam
 * possivelmente noutra e o `pg_advisory_unlock` caia numa terceira. Destravar
 * uma trava que a sessao nao segura nao levanta erro, apenas devolve `false` com
 * um WARNING; a trava original ficava pendurada na primeira conexao pelo tempo
 * de vida dela no pool. A proxima instalacao ou atualizacao que tentasse migrar
 * ficaria esperando para sempre - sem mensagem de erro, so parada.
 *
 * Com a conexao reservada, travar, migrar e destravar acontecem na MESMA sessao,
 * que e a unica forma de a trava significar algo.
 */
async function withMigrationLock<T>(
  db: Database,
  fn: (locked: Database) => Promise<T>,
): Promise<T> {
  const client: unknown = db.$client;
  if (!(client instanceof Pool)) {
    // Conexao unica (nao um pool): sessao e conexao ja sao a mesma coisa.
    return lockAround(db, fn);
  }

  const reservada = await client.connect();
  let travaSolta = false;
  try {
    const locked = drizzle(reservada, { schema }) as unknown as Database;
    const resultado = await lockAround(locked, fn);
    travaSolta = true;
    return resultado;
  } finally {
    // Se o destravamento nao chegou a acontecer, esta conexao pode ainda estar
    // segurando a trava. Devolve-la ao pool contaminaria a proxima migration;
    // destrui-la encerra a sessao, e o PostgreSQL libera a trava com ela.
    reservada.release(!travaSolta);
  }
}

async function lockAround<T>(db: Database, fn: (locked: Database) => Promise<T>): Promise<T> {
  await db.execute(sql`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY})`);
  try {
    return await fn(db);
  } finally {
    await db.execute(sql`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY})`);
  }
}

export async function runMigrations(db: Database, directory: string): Promise<MigrationResult> {
  return withMigrationLock(db, (locked) => applySource(locked, { id: KERNEL_SOURCE, directory }));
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

/**
 * Restringe o conjunto a aplicar.
 *
 * `ate` existe para a RESTAURACAO de backup: os dados de um arquivo pertencem
 * ao schema que existia quando ele foi tirado, entao o destino precisa ser
 * levado ate exatamente aquele ponto - nem menos, senao falta tabela, nem
 * mais, porque uma migration que transforma dados rodaria contra tabelas
 * vazias e o dado chegaria depois, sem a transformacao.
 *
 * E uma LISTA de identificadores, e nao um "ate a migration X": a ordem de
 * duas origens diferentes - kernel e modulos - nao e uma linha unica, e um
 * corte por posicao aplicaria migration de modulo que o backup nao tinha.
 */
export interface OpcoesDeAplicacao {
  readonly ate?: readonly string[];
}

/** Aplica uma origem. O chamador ja segura a trava. */
async function applySource(
  db: Database,
  source: MigrationSource,
  opcoes: OpcoesDeAplicacao = {},
): Promise<MigrationResult> {
  await ensureControlTable(db);

  const files = await migrationFiles(source.directory);
  const rows = await db.execute<{ id: string; checksum: string }>(
    sql`SELECT id, checksum FROM nexora_migrations`,
  );
  const applied = new Map(rows.rows.map((r) => [r.id, r.checksum]));

  const result: MigrationResult = { applied: [], skipped: [] };
  const permitidas = opcoes.ate ? new Set(opcoes.ate) : null;

  for (const file of files) {
    const id = qualify(source.id, file);
    // Fora do recorte: nao aplica e nao registra como pulada - ela nao foi
    // ignorada, ela ainda nao chegou a vez dela.
    if (permitidas && !permitidas.has(id)) continue;
    const content = await readFile(join(source.directory, file), "utf8");
    const hash = await checksum(content);
    const previous = applied.get(id);

    if (previous !== undefined) {
      if (previous !== hash) {
        throw new Error(
          `A migration ${id} mudou depois de aplicada (checksum divergente). ` +
            `Migration aplicada é um fato histórico desta instalação: crie uma nova ` +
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
        // eslint-disable-next-line no-restricted-syntax -- a migration e arquivo do disco, com checksum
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
  opcoes: OpcoesDeAplicacao = {},
): Promise<MigrationResult> {
  const applied: string[] = [];
  const skipped: string[] = [];

  await withMigrationLock(db, async (locked) => {
    for (const source of sources) {
      const result = await applySource(locked, source, opcoes);
      applied.push(...result.applied);
      skipped.push(...result.skipped);
    }
  });

  return { applied, skipped };
}

/** Pendentes de todas as origens, sem aplicar nada. */
/**
 * Migrations presentes no disco que ainda nao foram aplicadas, de todas as
 * origens.
 *
 * Somente leitura, entao funciona pelo papel restrito da aplicacao. Serve para
 * a API recusar a partida contra um banco desatualizado, em vez de responder
 * requisicoes com tabela faltando ou coluna antiga.
 *
 * Um banco totalmente vazio nao tem a tabela de controle, e a resposta
 * verdadeira ali e "tudo pendente" - que e exatamente o caso de uma instalacao
 * nova, o mais importante desta verificacao.
 */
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
