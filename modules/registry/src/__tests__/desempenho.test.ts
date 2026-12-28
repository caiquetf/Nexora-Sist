import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companies, withTenantTransaction, type Database } from "@nexora/core";
import { limiteSuperior, textoDeBusca } from "../domain/busca.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * CRITERIO DE SAIDA DA FASE 5 (ROADMAP.md).
 *
 * "Importar 200 mil produtos por CSV e listar com filtro em menos de 300 ms
 * (p95)."
 *
 * Este arquivo carrega 200 mil produtos DE VERDADE e mede a consulta que a tela
 * faz. Nao ha atalho honesto: medir com mil linhas provaria que mil linhas sao
 * rapidas, e o plano do PostgreSQL muda com o volume - a mesma consulta que usa
 * indice em mil linhas pode virar varredura sequencial em duzentas mil, e
 * ninguem descobre isso ate o cliente maior reclamar.
 *
 * ## O que e medido
 *
 * A consulta da listagem: filtro por texto, filtro por categoria e a contagem
 * do total - as tres coisas que a tela pede junto. Nao e o tempo da resposta
 * HTTP, que somaria rede e serializacao; e o tempo do BANCO, que e onde o
 * volume pesa e onde a decisao de indice se prova.
 *
 * ## Por que fica de fora do `pnpm test` comum
 *
 * A carga leva alguns minutos. Rodar isso a cada `pnpm test` mataria o ciclo de
 * quem desenvolve, e um teste que se aprende a pular nao protege nada. Roda com
 * `NEXORA_TESTE_DE_CARGA=1`, e o CI o executa num passo proprio.
 */

const CARGA = process.env.NEXORA_TESTE_DE_CARGA === "1";
const TOTAL = Number(process.env.NEXORA_CARGA_PRODUTOS ?? 200_000);
const LIMITE_MS = Number(process.env.NEXORA_CARGA_LIMITE_MS ?? 300);
const REPETICOES = 30;

describe.runIf(CARGA)("criterio de saida: 200 mil produtos", () => {
  let admin: Database;
  let db: Database;
  let empresa: string;
  let outraEmpresa: string;
  let categoriaRaiz: string;

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
    await limparTudo(admin);

    const criadas = await admin
      .insert(companies)
      .values([
        { legalName: "Rede Grande Ltda", document: "11111111000111" },
        { legalName: "Vizinha S/A", document: "22222222000122" },
      ])
      .returning();
    empresa = criadas[0]!.id;
    outraEmpresa = criadas[1]!.id;

    await carregar(admin, empresa, TOTAL);
    // Uma empresa vizinha com volume tambem: sem ela, o filtro de empresa
    // pareceria barato porque nao ha nada para filtrar - e o plano do
    // PostgreSQL seria outro.
    await carregar(admin, outraEmpresa, Math.floor(TOTAL / 10));

    const { rows } = await admin.execute<{ id: string }>(
      sql`SELECT id FROM registry_categories WHERE company_id = ${empresa} AND depth = 0 LIMIT 1`,
    );
    categoriaRaiz = rows[0]!.id;

    // `ANALYZE` explicito: sem estatisticas atualizadas o planejador escolhe
    // pelo palpite, e a medicao diria mais sobre o `autovacuum` do que sobre os
    // indices. Numa instalacao real quem faz isso e o autovacuum, com tempo.
    await admin.execute(sql`ANALYZE registry_products`);
    await admin.execute(sql`ANALYZE registry_categories`);
  }, 900_000);

  afterAll(fecharBancos);

  /** Executa a consulta N vezes e devolve o percentil 95 em milissegundos. */
  async function medir(rodar: () => Promise<unknown>): Promise<number> {
    // Duas execucoes fora da conta: a primeira paga o plano e o cache frio, e
    // medir isso mediria a primeira consulta apos a partida - que nao e o que
    // o operador vive o dia inteiro.
    await rodar();
    await rodar();

    const tempos: number[] = [];
    for (let i = 0; i < REPETICOES; i += 1) {
      const inicio = performance.now();
      await rodar();
      tempos.push(performance.now() - inicio);
    }
    tempos.sort((a, b) => a - b);
    return tempos[Math.floor(tempos.length * 0.95)] ?? tempos[tempos.length - 1]!;
  }

  it("a listagem com busca por texto responde dentro do limite", async () => {
    const p95 = await medir(() =>
      withTenantTransaction(db, empresa, (tx) =>
        tx.execute(sql`
            SELECT p.id, p.sku, p.name, p.sale_price, c.name AS categoria
            FROM registry_products p
            LEFT JOIN registry_categories c ON c.id = p.category_id
            WHERE p.company_id = ${empresa}
              AND p.deleted_at IS NULL
              AND p.is_active
              AND p.id IN (
                SELECT t.product_id FROM registry_product_terms t
                WHERE t.term >= ${"cristal"} AND t.term < ${limiteSuperior("cristal")}
              )
            ORDER BY lower(p.name), p.id
            LIMIT 25
          `),
      ),
    );
    console.log(`busca por texto: p95 = ${p95.toFixed(1)} ms`);
    expect(p95).toBeLessThan(LIMITE_MS);
  }, 120_000);

  it("a contagem do total, que a paginacao pede junto, tambem responde", async () => {
    // A tela pede as duas coisas: a pagina e o total. Medir so a pagina
    // esconderia metade do custo - e a contagem e a metade cara.
    const p95 = await medir(() =>
      withTenantTransaction(db, empresa, (tx) =>
        tx.execute(sql`
            SELECT count(*)
            FROM registry_products p
            WHERE p.company_id = ${empresa}
              AND p.deleted_at IS NULL
              AND p.is_active
              AND p.id IN (
                SELECT t.product_id FROM registry_product_terms t
                WHERE t.term >= ${"cristal"} AND t.term < ${limiteSuperior("cristal")}
              )
          `),
      ),
    );
    console.log(`contagem com busca: p95 = ${p95.toFixed(1)} ms`);
    expect(p95).toBeLessThan(LIMITE_MS);
  }, 120_000);

  it("o filtro por subarvore de categoria responde dentro do limite", async () => {
    const p95 = await medir(() =>
      withTenantTransaction(db, empresa, (tx) =>
        tx.execute(sql`
            SELECT p.id, p.sku, p.name
            FROM registry_products p
            WHERE p.company_id = ${empresa}
              AND p.deleted_at IS NULL
              AND p.category_id IN (
                SELECT id FROM registry_categories
                WHERE path LIKE (SELECT path FROM registry_categories WHERE id = ${categoriaRaiz}) || '%'
              )
            ORDER BY lower(p.name), p.id
            LIMIT 25
          `),
      ),
    );
    console.log(`filtro por categoria: p95 = ${p95.toFixed(1)} ms`);
    expect(p95).toBeLessThan(LIMITE_MS);
  }, 120_000);

  it("a busca pelo codigo de barras, do balcao, responde dentro do limite", async () => {
    // O caso mais sensivel a tempo de todos: o operador bipou o produto e o
    // cliente esta esperando. Meio segundo aqui e uma fila.
    const { rows } = await admin.execute<{ barcode: string }>(
      sql`SELECT barcode FROM registry_products WHERE company_id = ${empresa} AND barcode IS NOT NULL LIMIT 1`,
    );
    const codigo = rows[0]!.barcode;
    const p95 = await medir(() =>
      withTenantTransaction(db, empresa, (tx) =>
        tx.execute(sql`
            SELECT id, sku, name FROM registry_products
            WHERE company_id = ${empresa} AND deleted_at IS NULL AND barcode = ${codigo}
          `),
      ),
    );
    console.log(`busca por codigo de barras: p95 = ${p95.toFixed(1)} ms`);
    expect(p95).toBeLessThan(LIMITE_MS);
  }, 120_000);

  it("a carga de 200 mil produtos deixa a busca coerente com o cadastro", async () => {
    // A outra metade do criterio: "importar 200 mil produtos por CSV". O que
    // se prova aqui e que o indice invertido acompanhou a carga INTEIRA - um
    // gatilho que falhasse em silencio deixaria produtos cadastrados e
    // invisiveis na busca, que e o defeito mais caro possivel num catalogo.
    const { rows } = await admin.execute<{ produtos: string; comTermos: string }>(sql`
        SELECT
          (SELECT count(*) FROM registry_products WHERE deleted_at IS NULL)::text AS produtos,
          (SELECT count(DISTINCT product_id) FROM registry_product_terms)::text AS "comTermos"
      `);
    expect(rows[0]!.comTermos).toBe(rows[0]!.produtos);
  }, 120_000);

  it("a busca usa o indice de termos, e nao varredura", async () => {
    // O tempo sozinho nao prova a decisao: com cache quente uma varredura
    // pode caber no limite hoje e estourar com o dobro do volume. O PLANO e o
    // que diz se o indice esta sendo usado - e foi ele que revelou, com o
    // indice de texto anterior, que a RLS impedia o uso.
    //
    // Medido pelo papel da APLICACAO e dentro do escopo, porque e sob RLS que
    // a escolha do plano muda: com o papel dono e sem escopo, o indice de
    // texto antigo parecia funcionar.
    const plano = await withTenantTransaction(db, empresa, async (tx) => {
      const { rows } = await tx.execute<{ "QUERY PLAN": string }>(sql`
          EXPLAIN (FORMAT TEXT)
          SELECT p.id FROM registry_products p
          WHERE p.company_id = ${empresa}
            AND p.deleted_at IS NULL
            AND p.id IN (
              SELECT t.product_id FROM registry_product_terms t
              WHERE t.term >= ${"cristal"} AND t.term < ${limiteSuperior("cristal")}
            )
          LIMIT 25
        `);
      return rows.map((r) => r["QUERY PLAN"]).join("\n");
    });
    console.log(plano);
    // POR INDICE, sem exigir QUAL indice: com `LIMIT`, o planejador escolhe o
    // laco aninhado pela chave primaria `(product_id, term)`; sem ele, a
    // varredura de bitmap por `(company_id, term, product_id)`. Os dois estao
    // certos, e amarrar o teste a um deles reprovaria uma escolha melhor do
    // planejador. O que NAO pode acontecer e varrer a tabela de termos - foi
    // exatamente isso que o indice de texto anterior fazia com o produto.
    expect(plano).toMatch(
      /Index (Scan|Only Scan|Cond).*registry_product_terms|registry_product_terms.*Index/s,
    );
    expect(plano).not.toMatch(/Seq Scan on registry_product_terms/);
  }, 120_000);
});

/**
 * Carga em lotes, por `INSERT` em massa.
 *
 * Nao passa pelo servico de importacao de proposito: o que se mede aqui e a
 * CONSULTA, e usar o caminho da aplicacao para popular acrescentaria o tempo da
 * validacao linha a linha ao preparo, sem mudar em nada o que esta sob teste.
 */
async function carregar(db: Database, companyId: string, quantidade: number): Promise<void> {
  const [categoria] = await db
    .execute<{ id: string }>(
      sql`INSERT INTO registry_categories (id, company_id, name)
          VALUES (gen_random_uuid(), ${companyId}, 'Mercearia') RETURNING id`,
    )
    .then((r) => r.rows);
  const [subcategoria] = await db
    .execute<{ id: string }>(
      sql`INSERT INTO registry_categories (id, company_id, parent_id, name)
          VALUES (gen_random_uuid(), ${companyId}, ${categoria!.id}, 'Basicos') RETURNING id`,
    )
    .then((r) => r.rows);
  const [unidade] = await db
    .execute<{ id: string }>(
      sql`INSERT INTO registry_units (id, company_id, code, name)
          VALUES (gen_random_uuid(), ${companyId}, 'UNT', 'Unidade') RETURNING id`,
    )
    .then((r) => r.rows);

  // Nomes com vocabulario repetido, como um catalogo real: um nome unico por
  // produto faria toda busca devolver uma linha so, e a consulta pareceria mais
  // rapida do que e.
  const marcas = ["Cristal", "Uniao", "Doce", "Bom", "Real", "Sul", "Norte", "Bela"];
  const tipos = ["Acucar", "Cafe", "Arroz", "Feijao", "Farinha", "Oleo", "Sal", "Macarrao"];
  const tamanhos = ["500g", "1kg", "2kg", "5kg", "250ml", "900ml"];

  const LOTE = 2_000;
  for (let inicio = 0; inicio < quantidade; inicio += LOTE) {
    const valores: string[] = [];
    for (let i = inicio; i < Math.min(inicio + LOTE, quantidade); i += 1) {
      const nome = `${tipos[i % tipos.length]} ${marcas[i % marcas.length]} ${tamanhos[i % tamanhos.length]}`;
      const sku = `SKU-${String(i).padStart(7, "0")}`;
      // Codigo de barras so em parte deles, como num catalogo de verdade -
      // produto a granel nao tem.
      const barcode = i % 3 === 0 ? `2${String(i).padStart(11, "0")}` : null;
      const busca = textoDeBusca([nome, sku, barcode]);
      valores.push(
        `(gen_random_uuid(), '${companyId}', '${sku}', ${barcode ? `'${barcode}'` : "NULL"}, ` +
          `'${nome.replace(/'/g, "''")}', '${i % 5 === 0 ? subcategoria!.id : categoria!.id}', ` +
          `'${unidade!.id}', ${(i % 1000) / 10 + 1}, '${busca.replace(/'/g, "''")}')`,
      );
    }
    await db.execute(
      sql.raw(
        `INSERT INTO registry_products
           (id, company_id, sku, barcode, name, category_id, unit_id, sale_price, search_text)
         VALUES ${valores.join(",")}`,
      ),
    );
  }
}
