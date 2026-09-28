import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./app.harness";

/**
 * CHAVE POR EMPRESA, derivada do catalogo do banco.
 *
 * Este arquivo nasceu de uma constatacao incomoda. O defeito 1 do CLAUDE.md -
 * "chave estrangeira simples entre tabelas com company_id" - ja tinha sido
 * encontrado NOVE vezes, em cinco revisoes diferentes, escritas com semanas de
 * distancia. Sempre por leitura humana. Nunca por maquina. O proprio CLAUDE.md
 * registra: "tres vezes, sempre descoberto pela revisao, nunca por teste".
 *
 * O `rls-coverage.test.ts` ja derivava do catalogo a cobertura de RLS, e e por
 * isso que a RLS nao reincide. Faltava o equivalente para as chaves. Na
 * primeira execucao, esta verificacao achou DEZESSEIS violacoes - onze chaves e
 * cinco unicos -, quase o triplo do que a revisao humana tinha encontrado.
 *
 * ---------------------------------------------------------------------------
 * Por que a chave simples nao basta
 * ---------------------------------------------------------------------------
 *
 * Ela prova que a linha EXISTE, e nao que ela e da mesma empresa. A RLS nao
 * pega: a linha apontada tem o escopo dela correto, e a conferencia de FK roda
 * como DONO da tabela, por fora da policy. O banco aceita um vinculo entre
 * empresas, e o defeito so aparece quando um `ON DELETE CASCADE` apaga a linha
 * de um cliente porque OUTRO removeu a dele - o oposto da regra 1 do produto.
 *
 * Roda aqui, e nao em `packages/core`, por um motivo que vale registrar: o
 * banco de teste do core aplica apenas as migrations do KERNEL. E o harness
 * desta suite que aplica kernel MAIS as migrations de todo modulo instalado -
 * entao e o unico lugar onde o catalogo enxerga o schema inteiro.
 */

/**
 * Toda FK entre duas tabelas com `company_id` que NAO carrega `company_id`.
 *
 * A referencia a `companies` sai sozinha, sem precisar de excecao escrita:
 * `companies` nao tem coluna `company_id` - a chave de empresa dela e o proprio
 * `id` -, entao ela nao satisfaz a segunda condicao.
 */
const FKS_SEM_EMPRESA = sql`
  SELECT con.conname   AS constraint_name,
         rel.relname   AS tabela,
         frel.relname  AS referenciada
  FROM pg_constraint con
  JOIN pg_class rel       ON rel.oid = con.conrelid
  JOIN pg_class frel      ON frel.oid = con.confrelid
  JOIN pg_namespace n     ON n.oid = rel.relnamespace
  WHERE con.contype = 'f'
    AND n.nspname = 'public'
    AND EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = rel.oid AND a.attname = 'company_id' AND NOT a.attisdropped
    )
    AND EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = frel.oid AND a.attname = 'company_id' AND NOT a.attisdropped
    )
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(con.conkey) AS k(attnum)
      JOIN pg_attribute a ON a.attrelid = rel.oid AND a.attnum = k.attnum
      WHERE a.attname = 'company_id'
    )
  ORDER BY 1
`;

/**
 * Indice UNICO de tabela de empresa que nao inclui `company_id`.
 *
 * O outro lado da mesma moeda, e o que a contagem de inventario mostrou: um
 * unico em `(count_id, product_id)` deixa uma empresa receber erro de chave
 * duplicada por causa de uma linha de OUTRA, que ela nem enxerga. O conflito e
 * global; a visao e por empresa. O sintoma para quem opera e "o sistema nao
 * deixa eu contar este produto", sem nada explicando por que.
 *
 * A chave primaria fica de fora: ela e o `id` sozinho por desenho, e a
 * unicidade por empresa vem das constraints `UNIQUE (company_id, id)`.
 */
const UNICOS_SEM_EMPRESA = sql`
  SELECT i.relname AS indice, t.relname AS tabela
  FROM pg_index x
  JOIN pg_class i     ON i.oid = x.indexrelid
  JOIN pg_class t     ON t.oid = x.indrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE x.indisunique
    AND n.nspname = 'public'
    AND NOT x.indisprimary
    AND EXISTS (
      SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = t.oid AND a.attname = 'company_id' AND NOT a.attisdropped
    )
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(x.indkey) AS k(attnum)
      JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
      WHERE a.attname = 'company_id'
    )
  ORDER BY 1
`;

// `type` e nao `interface`: o `execute<T>` do drizzle exige `Record<string,
// unknown>`, e interface nao satisfaz assinatura de indice.
type LinhaFk = {
  constraint_name: string;
  tabela: string;
  referenciada: string;
};

type LinhaIndice = {
  indice: string;
  tabela: string;
};

describe("chave por empresa", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  /**
   * Chaves simples aceitas, com o motivo de cada uma.
   *
   * Uma tabela nova que apareca na consulta reprova o teste ate alguem
   * escrever aqui POR QUE ela pode ficar de fora - o mesmo desenho do
   * `FORA_DA_RLS`. Excecao sem motivo escrito vira folclore.
   */
  const FK_SIMPLES_ACEITA: ReadonlyMap<string, string> = new Map([
    [
      "settings_branch_id_branches_id_fk",
      "`settings` e do KERNEL e guarda preferencia por (chave, empresa, filial, usuario); " +
        "a empresa ja entra pela propria coluna da linha, e a filial e parte do escopo da " +
        "preferencia, nao um vinculo entre documentos",
    ],
  ]);

  /** Unicos globais aceitos, com o motivo. */
  const UNICO_GLOBAL_ACEITO: ReadonlyMap<string, string> = new Map([
    [
      "uq_refresh_token_hash",
      "o hash do refresh token e procurado ANTES de saber a empresa - e a consulta que " +
        "RESOLVE qual empresa e -, entao a unicidade precisa valer na instalacao inteira",
    ],
    [
      "uq_ecommerce_channel_chave_publica",
      "a chave publica da vitrine e o que RESOLVE a empresa: duas empresas com a mesma " +
        "chave fariam a loja de uma responder com o catalogo da outra, e nao haveria " +
        "escopo para desempatar. Unico na instalacao e o comportamento correto",
    ],
  ]);

  it("toda referência entre tabelas de empresa carrega company_id", async () => {
    const { rows } = await h.db.execute<LinhaFk>(FKS_SEM_EMPRESA);

    // A METADE ADVERSARIA (CLAUDE.md, defeito 6): se um erro na consulta
    // devolvesse sempre vazio, o teste passaria para sempre sem verificar nada.
    const { rows: todas } = await h.db.execute<{ n: string }>(sql`
      SELECT count(*)::text AS n FROM pg_constraint WHERE contype = 'f'
    `);
    expect(Number(todas[0]!.n)).toBeGreaterThan(30);

    const naoJustificadas = rows.filter((r) => !FK_SIMPLES_ACEITA.has(r.constraint_name));
    expect(
      naoJustificadas.map((r) => `${r.tabela}.${r.constraint_name} -> ${r.referenciada}`),
    ).toEqual([]);

    // O inverso tambem importa: uma excecao que deixou de existir sai da lista.
    const obsoletas = [...FK_SIMPLES_ACEITA.keys()].filter(
      (c) => !rows.some((r) => r.constraint_name === c),
    );
    expect(obsoletas).toEqual([]);
  });

  it("todo índice único de tabela de empresa inclui company_id", async () => {
    const { rows } = await h.db.execute<LinhaIndice>(UNICOS_SEM_EMPRESA);

    const naoJustificados = rows.filter((r) => !UNICO_GLOBAL_ACEITO.has(r.indice));
    expect(naoJustificados.map((r) => `${r.tabela}.${r.indice}`)).toEqual([]);

    const obsoletos = [...UNICO_GLOBAL_ACEITO.keys()].filter(
      (i) => !rows.some((r) => r.indice === i),
    );
    expect(obsoletos).toEqual([]);
  });
});
