import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { createDatabase, createPool, type Database } from "../persistence/db.js";
import { restaurarBackup, type Ferramentas } from "./index.js";
import type { CabecalhoDeBackup, MigracaoAplicada } from "./format.js";

/**
 * A unica verificacao que responde a pergunta certa.
 *
 * `verificarBackup` responde "o arquivo esta integro e a senha e esta". E
 * necessario e nao e suficiente: um arquivo perfeitamente cifrado pode conter
 * um dump que nao carrega, ou que carrega deixando orfaos. A diferenca entre as
 * duas perguntas so aparece no dia em que o backup e necessario - e nesse dia
 * ja e tarde.
 *
 * Entao aqui a resposta e obtida do unico jeito honesto: restaurando de
 * verdade, num banco temporario, e conferindo o resultado. O banco e criado e
 * descartado por esta funcao; nada toca a base de producao.
 *
 * Duas conferencias, e a segunda e a que importa:
 *
 * 1. **Ha dados.** Um backup de uma base viva que restaura vazio e o pior
 *    desfecho possivel: passa por backup ate alguem precisar dele.
 * 2. **Nenhum orfao de chave estrangeira.** A carga usa `--disable-triggers`,
 *    que desliga TAMBEM a checagem de integridade referencial - e essa e a
 *    troca que torna a restauracao possivel sem depender da ordem das tabelas.
 *    Desligar a checagem sem refaze-la depois transformaria o `pg_restore` num
 *    carregador que aceita qualquer coisa. Aqui ela e refeita, tabela a tabela.
 */

export interface OpcoesDeVerificacaoProfunda {
  readonly arquivo: string;
  readonly senha: string;
  /**
   * Conexao com privilegio de criar banco - normalmente a de manutencao,
   * apontando para `postgres`. O banco temporario nasce e morre aqui dentro.
   */
  readonly manutencaoUrl: string;
  /** Aplica o schema no banco temporario, ate o estado que o backup registra. */
  readonly prepararSchema: (
    destino: Database,
    migrations: readonly MigracaoAplicada[],
  ) => Promise<void>;
  readonly ferramentas?: Ferramentas;
  /** Prefixo do banco temporario. Existe para o teste nao colidir com o CI. */
  readonly prefixo?: string;
}

export interface TabelaVerificada {
  readonly tabela: string;
  readonly linhas: number;
}

export interface Orfao {
  readonly tabela: string;
  readonly restricao: string;
  readonly quantidade: number;
}

export type ResultadoProfundo =
  | {
      readonly ok: true;
      readonly cabecalho: CabecalhoDeBackup;
      readonly tabelas: readonly TabelaVerificada[];
      readonly totalDeLinhas: number;
    }
  | {
      readonly ok: false;
      readonly motivo: "restauracao_falhou" | "banco_vazio" | "integridade";
      readonly detalhe: string;
      readonly orfaos?: readonly Orfao[];
    };

export async function verificarRestaurando(
  opcoes: OpcoesDeVerificacaoProfunda,
): Promise<ResultadoProfundo> {
  const nome = `${opcoes.prefixo ?? "nexora_verifica"}_${process.pid}_${Date.now().toString(36)}`;
  const manutencao = createPool(opcoes.manutencaoUrl, 1);
  const dbManutencao = createDatabase(manutencao);

  const alvoUrl = new URL(opcoes.manutencaoUrl);
  alvoUrl.pathname = `/${nome}`;

  const pasta = await mkdtemp(join(tmpdir(), "nexora-verifica-"));
  let criado = false;

  try {
    // eslint-disable-next-line no-restricted-syntax -- nome gerado aqui: pid e instante
    await dbManutencao.execute(sql.raw(`CREATE DATABASE "${nome}"`));
    criado = true;

    const alvo = createPool(alvoUrl.toString(), 2);
    const destino = createDatabase(alvo);

    try {
      let cabecalho: CabecalhoDeBackup;
      try {
        const resultado = await restaurarBackup({
          databaseUrl: alvoUrl.toString(),
          arquivo: opcoes.arquivo,
          senha: opcoes.senha,
          temporario: join(pasta, "verificacao.dump"),
          ...(opcoes.ferramentas ? { ferramentas: opcoes.ferramentas } : {}),
          prepararSchema: (migrations) => opcoes.prepararSchema(destino, migrations),
        });
        cabecalho = resultado.cabecalho;
      } catch (e) {
        return {
          ok: false,
          motivo: "restauracao_falhou",
          detalhe: e instanceof Error ? e.message : String(e),
        };
      }

      const tabelas = await contarLinhas(destino);
      const totalDeLinhas = tabelas.reduce((soma, t) => soma + t.linhas, 0);
      if (totalDeLinhas === 0) {
        return {
          ok: false,
          motivo: "banco_vazio",
          detalhe:
            "a restauração terminou sem erro e não trouxe nenhuma linha. " +
            "Um backup que restaura vazio passa por backup até alguém precisar dele.",
        };
      }

      const orfaos = await procurarOrfaos(destino);
      if (orfaos.length > 0) {
        return {
          ok: false,
          motivo: "integridade",
          detalhe: orfaos
            .map((o) => `${o.tabela}.${o.restricao}: ${o.quantidade} linha(s) sem destino`)
            .join("; "),
          orfaos,
        };
      }

      return { ok: true, cabecalho, tabelas, totalDeLinhas };
    } finally {
      await alvo.end();
    }
  } finally {
    await rm(pasta, { recursive: true, force: true });
    if (criado) {
      // A conexao do proprio teste ja fechou, mas uma sessao pendurada - uma
      // consulta que ficou aberta, um cliente que nao encerrou - impediria a
      // queda e deixaria um banco orfao acumulando a cada verificacao.
      await dbManutencao.execute(sql`
        SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = ${nome}
      `);
      // eslint-disable-next-line no-restricted-syntax -- o mesmo nome gerado acima
      await dbManutencao.execute(sql.raw(`DROP DATABASE IF EXISTS "${nome}"`));
    }
    await manutencao.end();
  }
}

/** Linhas por tabela, direto do catalogo: tabela nova entra sozinha. */
async function contarLinhas(db: Database): Promise<TabelaVerificada[]> {
  const { rows } = await db.execute<{ tabela: string }>(sql`
    SELECT tablename AS tabela
    FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> 'nexora_migrations'
    ORDER BY tablename
  `);

  const contagens: TabelaVerificada[] = [];
  for (const { tabela } of rows) {
    // Contagem exata, e nao a estimativa do `pg_class.reltuples`: a estimativa
    // depende de `ANALYZE` e num banco recem-carregado ela e simplesmente zero.
    const { rows: total } = await db.execute<{ n: string }>(
      // eslint-disable-next-line no-restricted-syntax -- nome de tabela do catalogo do banco
      sql.raw(`SELECT count(*)::text AS n FROM "${tabela}"`),
    );
    contagens.push({ tabela, linhas: Number(total[0]?.n ?? "0") });
  }
  return contagens;
}

/**
 * Refaz a checagem de integridade referencial que a carga desligou.
 *
 * As restricoes vem do catalogo, e nao de uma lista escrita a mao: uma chave
 * estrangeira acrescentada por migration futura entra nesta verificacao sozinha
 * - e uma lista fixa envelheceria em silencio, que e o modo de falha mais caro
 * possivel numa verificacao de backup.
 */
async function procurarOrfaos(db: Database): Promise<Orfao[]> {
  const { rows } = await db.execute<{
    tabela: string;
    restricao: string;
    colunas: string;
    tabela_alvo: string;
    colunas_alvo: string;
  }>(sql`
    SELECT
      origem.relname       AS tabela,
      c.conname            AS restricao,
      (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
         FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS colunas,
      alvo.relname         AS tabela_alvo,
      (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.ord)
         FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
         JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum) AS colunas_alvo
    FROM pg_constraint c
    JOIN pg_class origem ON origem.oid = c.conrelid
    JOIN pg_class alvo   ON alvo.oid = c.confrelid
    JOIN pg_namespace n  ON n.oid = origem.relnamespace
    WHERE c.contype = 'f' AND n.nspname = 'public'
    ORDER BY origem.relname, c.conname
  `);

  const encontrados: Orfao[] = [];
  for (const r of rows) {
    // `NOT EXISTS` com as colunas da propria restricao: cobre chave composta,
    // que um `LEFT JOIN` escrito para uma coluna so deixaria passar.
    const condicao = r.colunas
      .split(", ")
      .map((coluna, i) => `o.${coluna} = d.${r.colunas_alvo.split(", ")[i]}`)
      .join(" AND ");
    const naoNulo = r.colunas
      .split(", ")
      .map((coluna) => `o.${coluna} IS NOT NULL`)
      .join(" AND ");

    const { rows: contagem } = await db.execute<{ n: string }>(
      // eslint-disable-next-line no-restricted-syntax -- tabelas e colunas do catalogo de FKs
      sql.raw(`
        SELECT count(*)::text AS n
        FROM "${r.tabela}" o
        WHERE ${naoNulo}
          AND NOT EXISTS (SELECT 1 FROM "${r.tabela_alvo}" d WHERE ${condicao})
      `),
    );
    const quantidade = Number(contagem[0]?.n ?? "0");
    if (quantidade > 0) {
      encontrados.push({ tabela: r.tabela, restricao: r.restricao, quantidade });
    }
  }
  return encontrados;
}
