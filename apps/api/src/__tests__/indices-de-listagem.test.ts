import { sql } from "drizzle-orm";
import { withTenantTransaction } from "@nexora/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

/**
 * As listagens sem filtro saem PELO INDICE, na ordem dele, sem ordenar.
 *
 * Vendas, compras e titulos listavam a empresa inteira ordenada por emissao
 * (ou vencimento), e nenhum indice comecava por (empresa, emissao): cada
 * pagina lia e ordenava todos os documentos da empresa. Com mil nao se nota;
 * com trezentos mil, cada "proxima pagina" ordena trezentos mil.
 *
 * O teste e sobre o PLANO, e nao sobre o tempo: com as tabelas pequenas do
 * teste o planejador preferiria varrer, e com `enable_seqscan` desligado ele
 * mostra o que FARIA se varrer fosse caro - que e o caso da instalacao grande.
 * Se o indice nao cobrir a ordem inteira (a emissao E o desempate), aparece um
 * `Sort` no plano, e e isso que este teste reprova.
 *
 * As consultas repetem a forma do que os servicos pedem: `WHERE company_id`,
 * a ordem com o desempate por `id`, `LIMIT` e `OFFSET`. Pelo papel da
 * aplicacao e dentro do escopo, porque e sob RLS que o plano e escolhido de
 * verdade.
 */
describe("indices das listagens", () => {
  let h: Harness;
  let companyId: string;

  beforeAll(async () => {
    h = await createHarness();
    await h.reset();
    companyId = (await seedUser(h.db, { role: "owner" })).companyId;
  });
  afterAll(() => h.close());

  async function plano(consulta: ReturnType<typeof sql>): Promise<string> {
    return withTenantTransaction(h.appDb, companyId, async (tx) => {
      await tx.execute(sql`SET LOCAL enable_seqscan = off`);
      const { rows } = await tx.execute<{ "QUERY PLAN": string }>(
        sql`EXPLAIN (FORMAT TEXT) ${consulta}`,
      );
      return rows.map((r) => r["QUERY PLAN"]).join("\n");
    });
  }

  it("vendas: da emissao mais recente, desempatada pelo id", async () => {
    const texto = await plano(sql`
      SELECT id FROM sales_orders WHERE company_id = ${companyId}
      ORDER BY issued_at DESC, id DESC LIMIT 25 OFFSET 50`);
    expect(texto).toMatch(/ix_sales_orders_emissao/);
    expect(texto).not.toMatch(/Sort/);
  });

  it("compras: da emissao mais recente, desempatada pelo id", async () => {
    const texto = await plano(sql`
      SELECT id FROM purchase_orders WHERE company_id = ${companyId}
      ORDER BY issued_at DESC, id DESC LIMIT 25 OFFSET 50`);
    expect(texto).toMatch(/ix_purchase_orders_emissao/);
    expect(texto).not.toMatch(/Sort/);
  });

  it("titulos: por vencimento, desempatado por numero e id", async () => {
    const texto = await plano(sql`
      SELECT id FROM finance_documents WHERE company_id = ${companyId}
      ORDER BY due_date, number, id LIMIT 25 OFFSET 50`);
    expect(texto).toMatch(/ix_finance_documents_vencimento_idx/);
    expect(texto).not.toMatch(/Sort/);
  });
});
