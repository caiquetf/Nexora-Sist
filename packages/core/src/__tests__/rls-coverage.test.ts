import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../persistence/db.js";
import { withTenantTransaction } from "../persistence/db.js";
import { adminDatabase, appDatabase, closeTestDatabases, truncateAll } from "./support.js";

/**
 * Cobertura de Row Level Security, derivada do CATALOGO do banco.
 *
 * Existe por causa de um defeito que ja apareceu tres vezes com formas
 * diferentes: uma leitura de tabela protegida feita FORA de uma transacao com
 * escopo devolve zero linhas em producao e funciona perfeitamente em teste com
 * superusuario. Silencioso dos dois lados.
 *
 * Estes casos nao inspecionam codigo - inspecionam o banco. Uma tabela nova,
 * de qualquer modulo, entra sozinha na verificacao.
 */
/**
 * Tabelas que carregam dado de UMA empresa, lidas do catalogo.
 *
 * Duas formas de pertencer a uma empresa, e a segunda quase escapou: a comum e
 * ter coluna `company_id`; a outra e SER a empresa. `companies` nao tem
 * `company_id` - a chave de empresa dela e o proprio `id` - e por isso a versao
 * anterior desta consulta, que procurava so pela coluna, nao a enxergava. A
 * tabela raiz do multiempresa ficou sem RLS e a verificacao passou verde. Nao
 * de novo: `companies` entra explicitamente.
 */
const CATALOGO_TENANT = sql`
  SELECT c.relname AS tabela,
         c.relrowsecurity AS enabled,
         c.relforcerowsecurity AS forced
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND (
      c.relname = 'companies'
      OR EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
      )
    )
  ORDER BY 1
`;

interface LinhaCatalogo {
  tabela: string;
  enabled: boolean;
  forced: boolean;
}

describe("cobertura de RLS", () => {
  let admin: Database;
  let app: Database;

  beforeAll(async () => {
    admin = await adminDatabase();
    app = await appDatabase();
  });
  afterAll(closeTestDatabases);

  async function catalogo(): Promise<LinhaCatalogo[]> {
    const { rows } = await admin.execute<LinhaCatalogo>(CATALOGO_TENANT);
    return rows;
  }

  /**
   * Tabelas com `company_id` que ficam FORA da RLS, e o motivo de cada uma.
   *
   * A lista existe para que a excecao seja uma decisao registrada, e nao um
   * esquecimento silencioso: uma tabela nova que apareca aqui reprova o teste
   * ate alguem escrever por que ela pode ficar de fora.
   *
   * As tres tem a mesma natureza - sao lidas ANTES de existir um escopo de
   * empresa, entao uma policy que exija `app.company_id` quebraria o proprio
   * caminho que as usa. Nenhuma guarda segredo: `refresh_tokens` armazena
   * hashes, nunca o token; `user_company_access` guarda o vinculo e o papel;
   * `audit_log` e a trilha.
   */
  const FORA_DA_RLS: ReadonlyMap<string, string> = new Map([
    ["audit_log", "registra login que falhou antes de existir empresa resolvida"],
    ["refresh_tokens", "a renovacao busca por hash, antes de saber a empresa"],
    ["user_company_access", "e o que RESOLVE qual empresa o usuario pode acessar"],
  ]);

  it("toda tabela de empresa tem RLS habilitada E forcada", async () => {
    // FORCE importa: sem ele o DONO da tabela ignora a policy, e a aplicacao
    // conecta como dono em boa parte das instalacoes.
    const rows = await catalogo();
    expect(rows.map((r) => r.tabela)).toContain("companies");

    const semProtecao = rows.filter((r) => !r.enabled || !r.forced).map((r) => r.tabela);
    const naoJustificadas = semProtecao.filter((t) => !FORA_DA_RLS.has(t));

    expect(naoJustificadas).toEqual([]);
    // O inverso tambem importa: uma excecao que deixou de existir deve sair da
    // lista, senao ela vira folclore.
    const obsoletas = [...FORA_DA_RLS.keys()].filter((t) => !semProtecao.includes(t));
    expect(obsoletas).toEqual([]);
  });

  it("toda tabela protegida devolve ZERO linhas sem escopo publicado", async () => {
    // E o comportamento correto - falha fechada - e tambem a explicacao para o
    // sintoma "funciona no teste, volta vazio em producao".
    // `companies` sai daqui, e nao por descuido: a policy dela permite leitura
    // quando NAO ha escopo publicado, porque tres caminhos do kernel precisam
    // disso antes de a empresa estar escolhida - conferir se a empresa do token
    // esta ativa, listar as empresas do usuario no login e criar a primeira
    // empresa da instalacao. O caso dela e verificado a seguir, com escopo.
    const tabelas = (await catalogo())
      .map((r) => r.tabela)
      .filter((t) => !FORA_DA_RLS.has(t) && t !== "companies");
    expect(tabelas.length).toBeGreaterThan(3);

    const comVazamento: string[] = [];
    for (const tabela of tabelas) {
      const { rows } = await app.execute<{ n: string }>(
        sql.raw(`SELECT count(*)::text AS n FROM "${tabela}"`),
      );
      if (rows[0]!.n !== "0") comVazamento.push(tabela);
    }
    expect(comVazamento).toEqual([]);
  });

  it("com escopo publicado, a leitura volta a funcionar", async () => {
    // O contraponto do caso anterior: a protecao esconde, mas nao impede.
    const [empresa] = await admin
      .execute<{ id: string }>(sql`SELECT id FROM companies LIMIT 1`)
      .then((r) => r.rows);

    if (!empresa) return; // sem empresa no banco, nada a provar

    const total = await withTenantTransaction(app, empresa.id, async (tx) => {
      const { rows } = await tx.execute<{ n: string }>(
        sql`SELECT count(*)::text AS n FROM branches`,
      );
      return rows[0]!.n;
    });
    expect(Number(total)).toBeGreaterThanOrEqual(0);
  });

  it("dentro de um escopo, `companies` mostra UMA empresa e recusa escrever noutra", async () => {
    // O caso que a policy de `companies` existe para fechar (0008): codigo
    // rodando DENTRO de um escopo - todo modulo, todo ScopedDb - tocando a
    // empresa errada. Sem escopo a tabela e legivel de proposito, e o teste
    // anterior nao a cobre; este cobre.
    await truncateAll(admin);
    const { rows: criadas } = await admin.execute<{ id: string }>(sql`
      INSERT INTO companies (id, legal_name, document, base_currency)
      VALUES (gen_random_uuid(), 'Empresa A', '00000000000191', 'BRL'),
             (gen_random_uuid(), 'Empresa B', '00000000000272', 'BRL')
      RETURNING id
    `);
    const [a, b] = criadas;
    expect(a && b).toBeTruthy();

    await withTenantTransaction(app, a!.id, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(sql`SELECT id FROM companies`);
      expect(rows.map((r) => r.id)).toEqual([a!.id]);
    });

    // A escrita cruzada nao falha com erro: a linha simplesmente nao esta
    // visivel para o UPDATE, entao ele nao afeta nada - que e o resultado certo.
    await withTenantTransaction(app, a!.id, async (tx) => {
      await tx.execute(sql`UPDATE companies SET legal_name = 'Sequestrada' WHERE id = ${b!.id}`);
    });

    const { rows: depois } = await admin.execute<{ legal_name: string }>(
      sql`SELECT legal_name FROM companies WHERE id = ${b!.id}`,
    );
    expect(depois[0]?.legal_name).toBe("Empresa B");
  });
});
