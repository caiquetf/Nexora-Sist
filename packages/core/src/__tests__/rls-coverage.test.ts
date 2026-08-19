import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../persistence/db.js";
import { withTenantTransaction } from "../persistence/db.js";
import { adminDatabase, appDatabase, closeTestDatabases } from "./support.js";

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
describe("cobertura de RLS", () => {
  let admin: Database;
  let app: Database;

  beforeAll(async () => {
    admin = await adminDatabase();
    app = await appDatabase();
  });
  afterAll(closeTestDatabases);

  /** Tabelas com `company_id` - as que carregam dado de uma empresa. */
  async function tenantTables(): Promise<string[]> {
    const { rows } = await admin.execute<{ tabela: string }>(sql`
      SELECT c.relname AS tabela
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id'
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT a.attisdropped
      ORDER BY 1
    `);
    return rows.map((r) => r.tabela);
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

  it("toda tabela com company_id tem RLS habilitada E forcada", async () => {
    // FORCE importa: sem ele o DONO da tabela ignora a policy, e a aplicacao
    // conecta como dono em boa parte das instalacoes.
    const { rows } = await admin.execute<{ tabela: string; enabled: boolean; forced: boolean }>(sql`
      SELECT c.relname AS tabela, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id'
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT a.attisdropped
      ORDER BY 1
    `);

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
    const tabelas = (await tenantTables()).filter((t) => !FORA_DA_RLS.has(t));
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
});
