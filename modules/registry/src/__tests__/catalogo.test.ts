import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, type Database } from "@nexora/core";
import { categories, productUnits, products, units } from "../schema/products.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * Categorias, unidades e produtos, contra o banco de verdade.
 *
 * O que se prova aqui e o que o BANCO garante - caminho materializado, ciclo
 * recusado, unicidade, isolamento. Regra que mora em gatilho nao se testa com
 * dublê: o dublê acerta o que o autor lembrou.
 */
describe("catalogo de produtos", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let unidade: string;

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    const criadas = await admin
      .insert(companies)
      .values([
        { legalName: "Acme Ltda", document: "11111111000111" },
        { legalName: "Globex S/A", document: "22222222000122" },
      ])
      .returning();
    acme = criadas[0]!.id;
    globex = criadas[1]!.id;

    const [un] = await admin
      .insert(units)
      .values({ companyId: acme, code: "UNT", name: "Unidade", decimals: 0 })
      .returning();
    unidade = un!.id;
  });

  /**
   * A mensagem que o PostgreSQL de fato mandou.
   *
   * O Drizzle embrulha o erro numa mensagem sobre a consulta e guarda o
   * original em `cause`. Afirmar sobre o embrulho passaria com QUALQUER falha -
   * inclusive uma coluna escrita errado.
   */
  function motivo(erro: unknown): string {
    const partes: string[] = [];
    let atual: unknown = erro;
    while (atual instanceof Error) {
      partes.push(atual.message);
      atual = atual.cause;
    }
    return partes.join(" | ");
  }

  async function categoria(nome: string, pai?: string): Promise<string> {
    const [criada] = await admin
      .insert(categories)
      .values({ companyId: acme, name: nome, parentId: pai ?? null })
      .returning();
    return criada!.id;
  }

  describe("preco de compra e custo", () => {
    // O custo, com preco de compra, e do banco: compra x (1 + custo financeiro).
    // Se a aplicacao escrevesse, a rota que esquecesse deixaria custo e compra
    // discordando, e o markup e a margem mentiriam juntos.
    const produto = async (valores: Record<string, string | null>) => {
      const [p] = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.company_id', ${acme}, true)`);
        return tx
          .insert(products)
          .values({
            companyId: acme,
            sku: `P${Math.random()}`,
            name: "Imagem",
            unitId: unidade,
            searchText: "imagem",
            ...valores,
          })
          .returning();
      });
      return p!;
    };
    const custo = async (id: string) =>
      (await admin.select({ c: products.costPrice }).from(products).where(eq(products.id, id)))[0]!
        .c;

    it("custo = compra x (1 + custo financeiro %)", async () => {
      const p = await produto({ purchasePrice: "59", costExtraPercent: "10" });
      expect(p.costPrice).toBe("64.900000");
    });

    it("sem custo financeiro, o custo e a propria compra", async () => {
      const p = await produto({ purchasePrice: "59" });
      expect(p.costPrice).toBe("59.000000");
    });

    it("custo gravado a mao com compra preenchida volta a concordar com a compra", async () => {
      // A metade adversaria: o caminho que a aplicacao nao usa - um UPDATE so
      // do custo, direto no banco.
      const p = await produto({ purchasePrice: "59", costExtraPercent: "10" });
      await admin.update(products).set({ costPrice: "1" }).where(eq(products.id, p.id));
      expect(await custo(p.id)).toBe("64.900000");
    });

    it("mudar a compra recalcula o custo", async () => {
      const p = await produto({ purchasePrice: "59" });
      await admin.update(products).set({ purchasePrice: "80" }).where(eq(products.id, p.id));
      expect(await custo(p.id)).toBe("80.000000");
    });

    it("sem preco de compra, o custo digitado vale como sempre", async () => {
      const p = await produto({ costPrice: "33.5" });
      expect(p.costPrice).toBe("33.500000");
    });

    it("recusa compra negativa e custo financeiro absurdo", async () => {
      await expect(produto({ purchasePrice: "-1" })).rejects.toThrow();
      await expect(produto({ purchasePrice: "10", costExtraPercent: "5000" })).rejects.toThrow();
    });
  });

  describe("unidades padrao", () => {
    // O cadastro de produto exigia criar a unidade antes - e a loja nao sabe
    // que precisa. Toda empresa nasce com a lista, venha de onde vier.
    const codigos = async (empresa: string) => {
      const linhas = await admin
        .select({ code: units.code })
        .from(units)
        .where(eq(units.companyId, empresa));
      return linhas.map((l) => l.code).sort();
    };

    it("toda empresa nova nasce com as unidades de medida comuns", async () => {
      const lista = await codigos(globex);
      for (const c of ["UN", "PC", "CX", "PCT", "KIT", "CM", "M", "L", "KG"]) {
        expect(lista).toContain(c);
      }
      // "UNT" e a do preparo deste teste, e so da Acme.
      expect(lista).not.toContain("UNT");
    });

    it("cada empresa ganha as proprias: nenhuma linha e compartilhada", async () => {
      const [daAcme] = await admin
        .select({ id: units.id })
        .from(units)
        .where(and(eq(units.companyId, acme), eq(units.code, "UN")));
      const [daGlobex] = await admin
        .select({ id: units.id })
        .from(units)
        .where(and(eq(units.companyId, globex), eq(units.code, "UN")));
      expect(daAcme!.id).not.toBe(daGlobex!.id);
    });

    it("a empresa criada pela aplicacao, sujeita a RLS, tambem recebe as suas", async () => {
      // O papel da aplicacao NAO ignora policy. A semeadura insere em tabela
      // com RLS forcada - se o gatilho nao publicasse o escopo da empresa nova,
      // a criacao da empresa inteira cairia aqui, e o superusuario nunca veria.
      const [nova] = await db
        .insert(companies)
        .values({ legalName: "Initech", document: "33333333000133" })
        .returning();
      expect(await codigos(nova!.id)).toContain("UN");
    });

    it("o gatilho devolve o escopo que havia antes, e nao deixa o da nova", async () => {
      // A empresa nova so entra SEM escopo (a policy de companies exige), e
      // quem a cria publica o escopo dela depois, de proposito. Se o gatilho
      // deixasse o da nova publicado, o que viesse a seguir na mesma
      // transacao gravaria nela sem ninguem ter pedido.
      const escopo = await db.transaction(async (tx) => {
        await tx.insert(companies).values({ legalName: "Hooli", document: "44444444000144" });
        const { rows } = await tx.execute<{ atual: string | null }>(
          sql`SELECT current_setting('app.company_id', true) AS atual`,
        );
        return rows[0]!.atual;
      });
      expect(escopo ?? "").toBe("");
    });

    it("a loja continua dona da lista: desativa e cria as dela", async () => {
      await admin
        .update(units)
        .set({ isActive: false })
        .where(and(eq(units.companyId, acme), eq(units.code, "DZ")));
      await admin.insert(units).values({ companyId: acme, code: "FD", name: "Fardo" });
      expect(await codigos(acme)).toEqual(expect.arrayContaining(["DZ", "FD"]));
    });
  });

  describe("o caminho materializado", () => {
    it("a raiz recebe o proprio id como caminho", async () => {
      const id = await categoria("Bebidas");
      const [linha] = await admin.select().from(categories).where(eq(categories.id, id));
      expect(linha!.path).toBe(`/${id}/`);
      expect(linha!.depth).toBe(0);
    });

    it("a filha herda o caminho do pai", async () => {
      const bebidas = await categoria("Bebidas");
      const refri = await categoria("Refrigerantes", bebidas);
      const [linha] = await admin.select().from(categories).where(eq(categories.id, refri));
      expect(linha!.path).toBe(`/${bebidas}/${refri}/`);
      expect(linha!.depth).toBe(1);
    });

    it("mover a categoria reescreve a SUBARVORE inteira", async () => {
      // Sem isto, o neto continuaria apontando para o caminho antigo e sumiria
      // da consulta por subarvore - em silencio, que e o pior modo de falha.
      const bebidas = await categoria("Bebidas");
      const naoAlcoolicas = await categoria("Nao alcoolicas", bebidas);
      const refri = await categoria("Refrigerantes", naoAlcoolicas);
      const mercearia = await categoria("Mercearia");

      await admin
        .update(categories)
        .set({ parentId: mercearia })
        .where(eq(categories.id, naoAlcoolicas));

      const [neto] = await admin.select().from(categories).where(eq(categories.id, refri));
      expect(neto!.path).toBe(`/${mercearia}/${naoAlcoolicas}/${refri}/`);
      expect(neto!.depth).toBe(2);
    });

    it("recusa mover uma categoria para dentro dela mesma", async () => {
      // O movimento produziria uma arvore sem raiz, e a consulta por subarvore
      // entraria em laco.
      const bebidas = await categoria("Bebidas");
      const refri = await categoria("Refrigerantes", bebidas);

      const erro = await admin
        .update(categories)
        .set({ parentId: refri })
        .where(eq(categories.id, bebidas))
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivo(erro)).toMatch(/dentro dela mesma/);
    });

    it("recusa duas irmas com o mesmo nome", async () => {
      // Na mesma pasta, "Refrigerantes" duas vezes e erro de digitacao, nao
      // escolha - e depois ninguem sabe em qual das duas o produto esta.
      const bebidas = await categoria("Bebidas");
      await categoria("Refrigerantes", bebidas);
      await expect(categoria("refrigerantes", bebidas)).rejects.toThrow();
    });

    it("permite o mesmo nome em pais diferentes", async () => {
      const bebidas = await categoria("Bebidas");
      const limpeza = await categoria("Limpeza");
      await categoria("Importados", bebidas);
      await expect(categoria("Importados", limpeza)).resolves.toBeTruthy();
    });

    it("recusa duas raizes com o mesmo nome", async () => {
      // As raizes tem `parent_id` nulo, e sem `NULLS NOT DISTINCT` o indice
      // unico as trataria como todas diferentes entre si.
      await categoria("Bebidas");
      await expect(categoria("Bebidas")).rejects.toThrow();
    });
  });

  describe("a consulta por subarvore", () => {
    it("traz o produto que esta tres niveis abaixo", async () => {
      // Quem escolhe "Bebidas" quer o refrigerante que esta em
      // Bebidas > Nao alcoolicas > Refrigerantes. Filtrar pela categoria exata
      // devolveria vazio, e o operador concluiria que nao ha produto nenhum.
      const bebidas = await categoria("Bebidas");
      const naoAlcoolicas = await categoria("Nao alcoolicas", bebidas);
      const refri = await categoria("Refrigerantes", naoAlcoolicas);

      await admin.insert(products).values({
        companyId: acme,
        sku: "REFRI-2L",
        name: "Refrigerante 2L",
        unitId: unidade,
        categoryId: refri,
        searchText: "refrigerante 2l refri 2l",
      });

      const [raiz] = await admin.select().from(categories).where(eq(categories.id, bebidas));
      const { rows } = await admin.execute<{ n: string }>(sql`
        SELECT count(*)::text AS n FROM registry_products p
        JOIN registry_categories c ON c.id = p.category_id
        WHERE c.path LIKE ${`${raiz!.path}%`}
      `);
      expect(rows[0]!.n).toBe("1");
    });
  });

  describe("a busca por texto", () => {
    beforeEach(async () => {
      await admin.insert(products).values([
        {
          companyId: acme,
          sku: "ACU-001",
          name: "Açúcar Cristal 1kg",
          unitId: unidade,
          searchText: "acucar cristal 1kg acu 001",
        },
        {
          companyId: acme,
          sku: "CAF-002",
          name: "Café Torrado 500g",
          unitId: unidade,
          searchText: "cafe torrado 500g caf 002",
        },
      ]);
    });

    const buscar = async (termo: string): Promise<number> => {
      const { rows } = await admin.execute<{ n: string }>(sql`
        SELECT count(*)::text AS n FROM registry_products
        WHERE to_tsvector('simple', search_text) @@ to_tsquery('simple', ${termo})
      `);
      return Number(rows[0]!.n);
    };

    it("acha sem acento o que foi cadastrado com acento", async () => {
      // Ninguem digita acento na busca. Uma busca que nao responde a isso e uma
      // busca que o operador desiste de usar.
      expect(await buscar("acucar:*")).toBe(1);
      expect(await buscar("cafe:*")).toBe(1);
    });

    it("acha por palavra no MEIO do nome", async () => {
      // `LIKE 'termo%'` acharia so pelo comeco. Quem procura "cristal" tem de
      // achar "Açúcar Cristal 1kg".
      expect(await buscar("cristal:*")).toBe(1);
      expect(await buscar("torrado:*")).toBe(1);
    });

    it("duas palavras exigem AS DUAS", async () => {
      expect(await buscar("acucar:* & cristal:*")).toBe(1);
      expect(await buscar("acucar:* & torrado:*")).toBe(0);
    });

    it("acha pelo codigo do produto", async () => {
      expect(await buscar("acu:*")).toBe(1);
    });
  });

  describe("as regras que o banco garante", () => {
    it("o mesmo SKU nao entra duas vezes na MESMA empresa", async () => {
      const base = {
        companyId: acme,
        sku: "REPETIDO",
        name: "Produto",
        unitId: unidade,
        searchText: "produto repetido",
      };
      await admin.insert(products).values(base);
      await expect(admin.insert(products).values(base)).rejects.toThrow();
    });

    it("o mesmo SKU entra em empresas diferentes", async () => {
      const [unGlobex] = await admin
        .insert(units)
        .values({ companyId: globex, code: "UNT", name: "Unidade" })
        .returning();

      await admin.insert(products).values({
        companyId: acme,
        sku: "COMPARTILHADO",
        name: "Produto",
        unitId: unidade,
        searchText: "produto",
      });
      await expect(
        admin.insert(products).values({
          companyId: globex,
          sku: "COMPARTILHADO",
          name: "Produto",
          unitId: unGlobex!.id,
          searchText: "produto",
        }),
      ).resolves.toBeTruthy();
    });

    it("recusa preco negativo", async () => {
      // Zero existe - brinde, amostra, bonificacao. Negativo nao.
      await expect(
        admin.insert(products).values({
          companyId: acme,
          sku: "NEG",
          name: "Produto",
          unitId: unidade,
          salePrice: "-1",
          searchText: "produto",
        }),
      ).rejects.toThrow();
    });

    it("recusa NCM que nao tem oito digitos", async () => {
      // NCM errado e multa, nao aviso.
      await expect(
        admin.insert(products).values({
          companyId: acme,
          sku: "NCM",
          name: "Produto",
          unitId: unidade,
          ncm: "1234",
          searchText: "produto",
        }),
      ).rejects.toThrow();
    });

    it("recusa fator de conversao zero", async () => {
      // Dividiria por zero na conversao de volta.
      const [p] = await admin
        .insert(products)
        .values({
          companyId: acme,
          sku: "CX",
          name: "Refrigerante",
          unitId: unidade,
          searchText: "refrigerante",
        })
        .returning();
      const [caixa] = await admin
        .insert(units)
        .values({ companyId: acme, code: "CXT", name: "Caixa" })
        .returning();

      await expect(
        admin.insert(productUnits).values({
          companyId: acme,
          productId: p!.id,
          unitId: caixa!.id,
          factor: "0",
        }),
      ).rejects.toThrow();
    });

    it("a mesma unidade nao entra duas vezes no mesmo produto", async () => {
      // Dizer que a caixa tem 12 e tambem 24 deixaria a conversao dependendo da
      // ordem da consulta.
      const [p] = await admin
        .insert(products)
        .values({
          companyId: acme,
          sku: "CX2",
          name: "Cerveja",
          unitId: unidade,
          searchText: "cerveja",
        })
        .returning();
      const [caixa] = await admin
        .insert(units)
        .values({ companyId: acme, code: "CXT", name: "Caixa" })
        .returning();

      const vinculo = { companyId: acme, productId: p!.id, unitId: caixa!.id, factor: "12" };
      await admin.insert(productUnits).values(vinculo);
      await expect(
        admin.insert(productUnits).values({ ...vinculo, factor: "24" }),
      ).rejects.toThrow();
    });

    it("recusa unidade com mais de seis casas decimais", async () => {
      await expect(
        admin.insert(units).values({ companyId: acme, code: "XX", name: "X", decimals: 7 }),
      ).rejects.toThrow();
    });
  });

  describe("isolamento", () => {
    it("toda tabela nova do modulo tem RLS com FORCE e policy", async () => {
      // Do CATALOGO: a tabela que um caso futuro acrescentar entra sozinha.
      const { rows } = await admin.execute<{
        tabela: string;
        forced: boolean;
        policies: number;
      }>(sql`
        SELECT c.relname AS tabela,
               c.relforcerowsecurity AS forced,
               (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid)::int AS policies
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'registry\\_%'
        ORDER BY 1
      `);
      expect(rows.length).toBeGreaterThanOrEqual(7);
      expect(rows.filter((r) => !r.forced || r.policies === 0)).toEqual([]);
    });

    it("uma consulta crua sem escopo nao devolve produto nenhum", async () => {
      await admin.insert(products).values({
        companyId: acme,
        sku: "ISOLADO",
        name: "Produto",
        unitId: unidade,
        searchText: "produto",
      });
      const { rows } = await db.execute<{ n: string }>(
        sql`SELECT count(*)::text AS n FROM registry_products`,
      );
      expect(rows[0]!.n).toBe("0");
    });
  });
});
