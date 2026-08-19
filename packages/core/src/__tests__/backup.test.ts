import { open, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, createPool, type Database } from "../persistence/db.js";
import { runMigrations } from "../persistence/migrate.js";
import {
  criarBackup,
  lerMetadados,
  migracoesAplicadas,
  restaurarBackup,
  verificarBackup,
  BancoNaoVazioError,
} from "../backup/index.js";
import {
  ADMIN_DATABASE_URL,
  MIGRATIONS_DIR,
  adminDatabase,
  closeTestDatabases,
  truncateAll,
} from "./support.js";

/**
 * Backup, verificacao e restauracao.
 *
 * Contra um PostgreSQL de verdade, com `pg_dump` e `pg_restore` de verdade, e
 * com a restauracao acontecendo num banco de verdade - criado e descartado pelo
 * proprio teste. Um teste de backup que nao restaura nao testou backup: prova
 * apenas que um arquivo foi escrito, que e exatamente o que toda instalacao com
 * backup quebrado ja tem.
 */

const SENHA = "uma-frase-longa-de-backup";
/**
 * Custo de derivacao baixo SO no teste.
 *
 * O padrao gasta ~64 MiB e algumas centenas de milissegundos por chamada, e
 * este arquivo deriva chave em quase todo caso. O que se testa aqui e o
 * formato e o fluxo; a forca do scrypt e responsabilidade do parametro, que
 * viaja no cabecalho e e conferido em caso proprio.
 */
const CUSTO_DE_TESTE = { N: 2 ** 10, r: 8, p: 1 };

let admin: Database;
let pasta: string;
let contador = 0;

/** Um banco descartavel para cada restauracao. */
async function bancoNovo(): Promise<{ url: string; nome: string; descartar: () => Promise<void> }> {
  const nome = `nexora_restore_${process.pid}_${++contador}`;
  const raiz = new URL(ADMIN_DATABASE_URL);
  raiz.pathname = "/postgres";
  const poolRaiz = createPool(raiz.toString(), 1);
  const dbRaiz = createDatabase(poolRaiz);
  await dbRaiz.execute(sql.raw(`DROP DATABASE IF EXISTS "${nome}"`));
  await dbRaiz.execute(sql.raw(`CREATE DATABASE "${nome}"`));
  await poolRaiz.end();

  const alvo = new URL(ADMIN_DATABASE_URL);
  alvo.pathname = `/${nome}`;
  return {
    url: alvo.toString(),
    nome,
    descartar: async () => {
      const p = createPool(raiz.toString(), 1);
      await createDatabase(p).execute(sql.raw(`DROP DATABASE IF EXISTS "${nome}"`));
      await p.end();
    },
  };
}

/** Dado reconhecivel: se ele voltar inteiro, os bytes atravessaram o caminho todo. */
async function semear(db: Database): Promise<{ empresa: string; filial: string }> {
  const { rows } = await db.execute<{ id: string }>(sql`
    INSERT INTO companies (id, legal_name, trade_name, document, base_currency)
    VALUES (gen_random_uuid(), 'Comercio de Teste LTDA',
            'Acentuacao: cafe, acao, R$ 1.234,56', '12345678000190', 'BRL')
    RETURNING id
  `);
  const empresa = rows[0]!.id;
  const { rows: filiais } = await db.execute<{ id: string }>(sql`
    INSERT INTO branches (id, company_id, code, name, is_headquarters)
    VALUES (gen_random_uuid(), ${empresa}, '001', 'Matriz', true)
    RETURNING id
  `);
  return { empresa, filial: filiais[0]!.id };
}

beforeAll(async () => {
  admin = await adminDatabase();
  pasta = await mkdtemp(join(tmpdir(), "nexora-backup-"));
});
afterAll(async () => {
  await rm(pasta, { recursive: true, force: true });
  await closeTestDatabases();
});
beforeEach(() => truncateAll(admin));

async function tirarBackup(nome = `b${++contador}.nxbk`): Promise<string> {
  const destino = join(pasta, nome);
  await criarBackup({
    databaseUrl: ADMIN_DATABASE_URL,
    destino,
    senha: SENHA,
    instalacao: "NXR-A2B3-C4D5-E6F7",
    versaoApp: "0.1.0",
    migrations: await migracoesAplicadas(admin),
    custo: CUSTO_DE_TESTE,
  });
  return destino;
}

describe("o arquivo", () => {
  it("responde de quando e, sem exigir a senha", async () => {
    await semear(admin);
    const arquivo = await tirarBackup();

    const meta = await lerMetadados(arquivo);
    expect(meta.ok).toBe(true);
    if (!meta.ok) return;

    // Escolher entre trinta arquivos numa pasta nao pode exigir tentar
    // restaurar os trinta.
    expect(meta.cabecalho.instalacao).toBe("NXR-A2B3-C4D5-E6F7");
    expect(meta.cabecalho.migrations.length).toBeGreaterThan(0);
    expect(Date.parse(meta.cabecalho.criadoEm)).toBeLessThanOrEqual(Date.now());
  });

  it("nao carrega dado de negocio no cabecalho legivel", async () => {
    await semear(admin);
    const arquivo = await tirarBackup();

    const f = await open(arquivo, "r");
    const inicio = Buffer.alloc(64 * 1024);
    const { bytesRead } = await f.read(inicio, 0, inicio.length, 0);
    await f.close();

    // O cabecalho e legivel de proposito; o que ele NAO pode conter e o dado
    // do cliente, senao o sigilo do backup dependeria de ninguem abrir o
    // arquivo num editor de texto.
    const legivel = inicio.subarray(0, Math.min(bytesRead, 4096)).toString("utf8");
    expect(legivel).not.toContain("Comercio de Teste");
    expect(legivel).not.toContain("12345678000190");
  });

  it("recusa arquivo que nao e backup do NEXORA", async () => {
    const impostor = join(pasta, "qualquer.txt");
    const { writeFile } = await import("node:fs/promises");
    await writeFile(impostor, "isto e um arquivo de texto qualquer\ncom duas linhas\n");

    const meta = await lerMetadados(impostor);
    expect(meta.ok).toBe(false);
    if (!meta.ok) expect(meta.motivo).toBe("nao_e_backup_nexora");
  });
});

describe("a verificacao", () => {
  it("aprova o arquivo intacto com a senha certa", async () => {
    await semear(admin);
    const arquivo = await tirarBackup();

    const resultado = await verificarBackup(arquivo, SENHA);
    expect(resultado.ok).toBe(true);
    if (resultado.ok) expect(resultado.bytesDeDados).toBeGreaterThan(0);
  });

  it("reprova a senha errada", async () => {
    await semear(admin);
    const arquivo = await tirarBackup();

    const resultado = await verificarBackup(arquivo, "outra-frase-qualquer");
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toBe("senha_ou_arquivo_alterado");
  });

  it("reprova um unico byte trocado no corpo", async () => {
    await semear(admin);
    const arquivo = await tirarBackup();
    const { size } = await stat(arquivo);

    // Disco ruim, copia interrompida, alguem "consertando" o arquivo: em todos
    // os casos a restauracao precisa recusar, e nao carregar 80% dos dados.
    const f = await open(arquivo, "r+");
    const meio = Buffer.alloc(1);
    const posicao = Math.floor(size / 2);
    await f.read(meio, 0, 1, posicao);
    meio[0] = (meio[0]! ^ 0xff) & 0xff;
    await f.write(meio, 0, 1, posicao);
    await f.close();

    const resultado = await verificarBackup(arquivo, SENHA);
    expect(resultado.ok).toBe(false);
  });

  it("reprova cabecalho adulterado, mesmo com o corpo intacto", async () => {
    await semear(admin);
    const arquivo = await tirarBackup();

    const { readFile, writeFile } = await import("node:fs/promises");
    const bruto = await readFile(arquivo);
    const fim = bruto.indexOf(0x0a, bruto.indexOf(0x0a) + 1);
    const cabecalho = JSON.parse(
      bruto.subarray(bruto.indexOf(0x0a) + 1, fim).toString("utf8"),
    ) as Record<string, unknown>;
    // Mentir sobre a versao do schema faria os dados serem carregados numa
    // estrutura que nao e a deles. O cabecalho entra na autenticacao para que
    // isso quebre a verificacao em vez de produzir uma restauracao errada.
    cabecalho.versaoApp = "9.9.9";
    const novo = Buffer.concat([
      Buffer.from(`NEXORABK1\n${JSON.stringify(cabecalho)}\n`, "utf8"),
      bruto.subarray(fim + 1),
    ]);
    const adulterado = join(pasta, "adulterado.nxbk");
    await writeFile(adulterado, novo);

    const resultado = await verificarBackup(adulterado, SENHA);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.motivo).toBe("senha_ou_arquivo_alterado");
  });

  it("reprova arquivo truncado", async () => {
    await semear(admin);
    const arquivo = await tirarBackup();
    const { size } = await stat(arquivo);

    const cortado = join(pasta, "cortado.nxbk");
    const { readFile, writeFile } = await import("node:fs/promises");
    await writeFile(cortado, (await readFile(arquivo)).subarray(0, size - 40));

    const resultado = await verificarBackup(cortado, SENHA);
    expect(resultado.ok).toBe(false);
  });
});

/**
 * Restaurar cria um banco, aplica todas as migrations e roda o `pg_restore`.
 * Nao cabe no limite padrao de 5 s, e apertar o limite so produziria falha
 * intermitente em maquina mais lenta - que e o pior tipo de teste.
 */
const LIMITE = { timeout: 60_000 };

describe("a restauracao", () => {
  it("devolve os dados num banco vazio", LIMITE, async () => {
    const semeado = await semear(admin);
    const arquivo = await tirarBackup();
    const alvo = await bancoNovo();
    const pool = createPool(alvo.url, 2);

    try {
      const destino = createDatabase(pool);

      await restaurarBackup({
        databaseUrl: alvo.url,
        arquivo,
        senha: SENHA,
        temporario: join(pasta, "restauracao.dump"),
        prepararSchema: async () => {
          await runMigrations(destino, MIGRATIONS_DIR);
        },
      });

      const { rows } = await destino.execute<{ id: string; trade_name: string }>(
        sql`SELECT id, trade_name FROM companies`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.id).toBe(semeado.empresa);
      // Acentuacao e simbolo de moeda atravessando intactos: prova que a
      // codificacao sobreviveu ao dump, a cifra e a carga.
      expect(rows[0]!.trade_name).toBe("Acentuacao: cafe, acao, R$ 1.234,56");

      const { rows: filiais } = await destino.execute<{ id: string }>(sql`SELECT id FROM branches`);
      expect(filiais[0]!.id).toBe(semeado.filial);
    } finally {
      // Fechar no `finally`, e nao no fim do `try`: uma expectativa que falha
      // pula o fechamento, e a queda do banco temporario passa a falhar com
      // "ha outra sessao usando" - escondendo o erro de verdade.
      await pool.end();
      await alvo.descartar();
    }
  });

  it("recusa banco de destino que ja tem dados", LIMITE, async () => {
    await semear(admin);
    const arquivo = await tirarBackup();
    const alvo = await bancoNovo();
    const pool = createPool(alvo.url, 1);

    try {
      await runMigrations(createDatabase(pool), MIGRATIONS_DIR);
      await pool.end();

      // O schema ja existe: restaurar por cima apagaria ou misturaria duas
      // realidades. A recusa e a resposta certa, e nao uma escolha automatica.
      await expect(
        restaurarBackup({
          databaseUrl: alvo.url,
          arquivo,
          senha: SENHA,
          temporario: join(pasta, "recusada.dump"),
          prepararSchema: async () => {},
        }),
      ).rejects.toBeInstanceOf(BancoNaoVazioError);
    } finally {
      await pool.end().catch(() => undefined);
      await alvo.descartar();
    }
  });

  it("nao deixa o dump em claro no disco depois de terminar", LIMITE, async () => {
    await semear(admin);
    const arquivo = await tirarBackup();
    const alvo = await bancoNovo();
    const temporario = join(pasta, "vestigio.dump");
    const pool = createPool(alvo.url, 1);

    try {
      const destino = createDatabase(pool);
      await restaurarBackup({
        databaseUrl: alvo.url,
        arquivo,
        senha: SENHA,
        temporario,
        prepararSchema: async () => {
          await runMigrations(destino, MIGRATIONS_DIR);
        },
      });

      // O temporario e um dump EM CLARO dos dados do cliente: deixa-lo para
      // tras anularia a criptografia do backup para quem tem acesso ao disco.
      await expect(stat(temporario)).rejects.toThrow();
    } finally {
      await pool.end();
      await alvo.descartar();
    }
  });

  it("apaga o dump em claro tambem quando a restauracao falha", LIMITE, async () => {
    await semear(admin);
    const arquivo = await tirarBackup();
    const alvo = await bancoNovo();
    const temporario = join(pasta, "vestigio-de-falha.dump");

    try {
      await expect(
        restaurarBackup({
          databaseUrl: alvo.url,
          arquivo,
          senha: SENHA,
          temporario,
          // Sem schema, o `pg_restore` falha: as tabelas nao existem.
          prepararSchema: async () => {},
        }),
      ).rejects.toThrow();

      await expect(stat(temporario)).rejects.toThrow();
    } finally {
      await alvo.descartar();
    }
  });
});
