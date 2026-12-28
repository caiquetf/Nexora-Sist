import { companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Atributos e variacoes, pela borda HTTP.
 *
 * O caso que motivou: a loja de artigos religiosos cadastra a mesma imagem em
 * tres tamanhos, e precisa achar "tudo de Sao Bento" sem depender de como o
 * nome foi digitado.
 */
describe("atributos e variacoes de produto", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let unidade: string;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  const servidor = () => h.app.getHttpServer();

  beforeEach(async () => {
    await h.reset();
    const user = await seedUser(h.db, { role: "admin" });
    companyId = user.companyId;
    const { body } = await request(servidor())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    auth = `Bearer ${body.accessToken}`;
    await h.db.insert(companyModules).values({
      companyId,
      moduleId: "registry",
      isActive: true,
      activatedAt: new Date(),
    });
    const un = await request(servidor())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UNT", name: "Unidade" })
      .expect(201);
    unidade = un.body.id;
  });

  const criarAtributo = (corpo: Record<string, unknown>) =>
    request(servidor()).post(`${api}/registry/attributes`).set("Authorization", auth).send(corpo);

  const criarProduto = (corpo: Record<string, unknown>) =>
    request(servidor())
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({ unitId: unidade, ...corpo });

  const editarProduto = (id: string, corpo: Record<string, unknown>) =>
    request(servidor())
      .patch(`${api}/registry/products/${id}`)
      .set("Authorization", auth)
      .send(corpo);

  describe("atributos", () => {
    it("cria o atributo com os valores, normalizando espacos e ignorando repetidos", async () => {
      const res = await criarAtributo({
        name: "  Tamanho ",
        values: ["20 cm", "30  cm", "20 CM"],
      }).expect(201);
      expect(res.body.name).toBe("Tamanho");
      expect(res.body.values.map((v: { value: string }) => v.value).sort()).toEqual([
        "20 cm",
        "30 cm",
      ]);
    });

    it("recusa o mesmo nome de atributo, como conflito", async () => {
      await criarAtributo({ name: "Material" }).expect(201);
      const res = await criarAtributo({ name: "material" }).expect(409);
      expect(res.body.message).toMatch(/já existe/i);
    });

    it("o produto recebe um valor novo digitado no formulario", async () => {
      const santo = (await criarAtributo({ name: "Santo" }).expect(201)).body;
      const p = await criarProduto({
        sku: "IMG-SB",
        name: "Imagem Sao Bento",
        attributes: [{ attributeId: santo.id, value: "São Bento" }],
      }).expect(201);
      expect(p.body.attributes).toEqual([
        expect.objectContaining({ attributeName: "Santo", value: "São Bento" }),
      ]);

      // O segundo produto com o mesmo santo, com outra caixa, reaproveita o valor.
      const p2 = await criarProduto({
        sku: "TER-SB",
        name: "Terco",
        attributes: [{ attributeId: santo.id, value: "são bento" }],
      }).expect(201);
      expect(p2.body.attributes[0].valueId).toBe(p.body.attributes[0].valueId);
    });

    it("filtra a lista por valor - consulta exata, alem de qualquer pagina", async () => {
      const santo = (await criarAtributo({ name: "Santo" }).expect(201)).body;
      for (let i = 0; i < 30; i++) {
        await criarProduto({ sku: `X${i}`, name: `Vela ${i}` }).expect(201);
      }
      const p = await criarProduto({
        sku: "ZZZ",
        name: "Zzz ultima da lista",
        attributes: [{ attributeId: santo.id, value: "Sao Jose" }],
      }).expect(201);
      const lista = await request(servidor())
        .get(`${api}/registry/products?attributeValueId=${p.body.attributes[0].valueId}`)
        .set("Authorization", auth)
        .expect(200);
      expect(lista.body.total).toBe(1);
      expect(lista.body.items[0].sku).toBe("ZZZ");
    });

    it("na edicao, a lista substitui a anterior; ausente, nao mexe", async () => {
      const santo = (await criarAtributo({ name: "Santo" }).expect(201)).body;
      const material = (await criarAtributo({ name: "Material" }).expect(201)).body;
      const p = await criarProduto({
        sku: "IMG",
        name: "Imagem",
        attributes: [
          { attributeId: santo.id, value: "Sao Jose" },
          { attributeId: material.id, value: "Resina" },
        ],
      }).expect(201);

      const soNome = await editarProduto(p.body.id, { name: "Imagem nova" }).expect(200);
      expect(soNome.body.attributes).toHaveLength(2);

      const semMaterial = await editarProduto(p.body.id, {
        attributes: [
          { attributeId: santo.id, value: "Sao Jose" },
          { attributeId: material.id, value: "" },
        ],
      }).expect(200);
      expect(semMaterial.body.attributes).toEqual([
        expect.objectContaining({ attributeName: "Santo" }),
      ]);
    });

    it("recusa o mesmo atributo duas vezes no produto", async () => {
      const tamanho = (await criarAtributo({ name: "Tamanho" }).expect(201)).body;
      await criarProduto({
        sku: "IMG",
        name: "Imagem",
        attributes: [
          { attributeId: tamanho.id, value: "20 cm" },
          { attributeId: tamanho.id, value: "30 cm" },
        ],
      }).expect(400);
    });

    it("atributo inexistente responde 404 e nao grava o produto", async () => {
      await criarProduto({
        sku: "IMG",
        name: "Imagem",
        attributes: [{ attributeId: "01900000-0000-7000-8000-000000000000", value: "x" }],
      }).expect(404);
      const lista = await request(servidor())
        .get(`${api}/registry/products`)
        .set("Authorization", auth)
        .expect(200);
      expect(lista.body.total).toBe(0);
    });

    it("renomear o valor corrige todos os produtos que o usam", async () => {
      const material = (await criarAtributo({ name: "Material" }).expect(201)).body;
      const p = await criarProduto({
        sku: "IMG",
        name: "Imagem",
        attributes: [{ attributeId: material.id, value: "Resna" }],
      }).expect(201);
      await request(servidor())
        .patch(`${api}/registry/attributes/${material.id}/values/${p.body.attributes[0].valueId}`)
        .set("Authorization", auth)
        .send({ value: "Resina" })
        .expect(200);
      const lido = await request(servidor())
        .get(`${api}/registry/products/${p.body.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(lido.body.attributes[0].value).toBe("Resina");
    });

    it("quem so consulta le os atributos e nao os altera", async () => {
      const vendedor = await seedUser(h.db, { role: "operator", companyId });
      const { body } = await request(servidor())
        .post(`${api}/auth/login`)
        .send({ email: vendedor.email, password: vendedor.password })
        .expect(200);
      const authVendedor = `Bearer ${body.accessToken}`;
      await request(servidor())
        .get(`${api}/registry/attributes`)
        .set("Authorization", authVendedor)
        .expect(200);
      await request(servidor())
        .post(`${api}/registry/attributes`)
        .set("Authorization", authVendedor)
        .send({ name: "Santo" })
        .expect(403);
    });
  });

  describe("variacoes", () => {
    it("a ficha mostra a familia inteira, de qualquer ponto dela", async () => {
      const principal = (await criarProduto({ sku: "NSA", name: "Imagem Aparecida" })).body;
      const v20 = (
        await criarProduto({
          sku: "NSA-20",
          name: "Imagem Aparecida 20 cm",
          variantOf: principal.id,
        })
      ).body;
      await criarProduto({
        sku: "NSA-30",
        name: "Imagem Aparecida 30 cm",
        variantOf: principal.id,
      });

      const deUmaVariacao = await request(servidor())
        .get(`${api}/registry/products/${v20.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(deUmaVariacao.body.variantOf).toBe(principal.id);
      expect(deUmaVariacao.body.variants).toHaveLength(3);
      expect(deUmaVariacao.body.variants.find((v: { isMain: boolean }) => v.isMain).id).toBe(
        principal.id,
      );
    });

    it("produto sem variacao nao traz familia", async () => {
      const p = (await criarProduto({ sku: "SO", name: "Sozinho" })).body;
      expect(p.variants).toEqual([]);
    });

    it("recusa variacao de variacao com uma frase, e nao com erro interno", async () => {
      const principal = (await criarProduto({ sku: "NSA", name: "A" })).body;
      const v20 = (await criarProduto({ sku: "NSA-20", name: "B", variantOf: principal.id })).body;
      const res = await criarProduto({ sku: "NSA-X", name: "C", variantOf: v20.id }).expect(400);
      expect(res.body.message).toMatch(/principal/i);
    });

    it("recusa transformar em variacao um principal que ja tem variacoes", async () => {
      const principal = (await criarProduto({ sku: "NSA", name: "A" })).body;
      await criarProduto({ sku: "NSA-20", name: "B", variantOf: principal.id }).expect(201);
      const outro = (await criarProduto({ sku: "SJ", name: "C" })).body;
      const res = await editarProduto(principal.id, { variantOf: outro.id }).expect(400);
      expect(res.body.message).toMatch(/já tem variações/i);
    });

    it("recusa principal inexistente, e desfaz o vinculo com vazio", async () => {
      await criarProduto({
        sku: "X",
        name: "X",
        variantOf: "01900000-0000-7000-8000-000000000000",
      }).expect(404);

      const principal = (await criarProduto({ sku: "NSA", name: "A" })).body;
      const v = (await criarProduto({ sku: "NSA-20", name: "B", variantOf: principal.id })).body;
      const solto = await editarProduto(v.id, { variantOf: "" }).expect(200);
      expect(solto.body.variantOf).toBeNull();
      expect(solto.body.variants).toEqual([]);
    });
  });

  describe("pacote de artigos religiosos", () => {
    const aplicar = () =>
      request(servidor())
        .post(`${api}/registry/segment-packs/artigos-religiosos/apply`)
        .set("Authorization", auth);

    it("cria categorias, atributos e valores", async () => {
      const res = await aplicar().expect(200);
      expect(res.body.categoriesCreated).toBeGreaterThan(5);
      expect(res.body.attributesCreated).toBe(5);
      const atributos = await request(servidor())
        .get(`${api}/registry/attributes`)
        .set("Authorization", auth)
        .expect(200);
      const santo = atributos.body.find((a: { name: string }) => a.name === "Santo / devoção");
      expect(santo.values.map((v: { value: string }) => v.value)).toContain("São Bento");
    });

    it("aplicar de novo nao duplica, nem desfaz o que a loja mudou", async () => {
      await aplicar().expect(200);
      const antes = await request(servidor())
        .get(`${api}/registry/attributes`)
        .set("Authorization", auth);
      const material = antes.body.find((a: { name: string }) => a.name === "Material");
      const gesso = material.values.find((v: { value: string }) => v.value === "Gesso");
      await request(servidor())
        .patch(`${api}/registry/attributes/${material.id}/values/${gesso.id}`)
        .set("Authorization", auth)
        .send({ isActive: false })
        .expect(200);

      const segunda = await aplicar().expect(200);
      expect(segunda.body).toEqual({
        categoriesCreated: 0,
        attributesCreated: 0,
        valuesCreated: 0,
      });

      const depois = await request(servidor())
        .get(`${api}/registry/attributes`)
        .set("Authorization", auth);
      const gessoDepois = depois.body
        .find((a: { name: string }) => a.name === "Material")
        .values.find((v: { value: string }) => v.value === "Gesso");
      expect(gessoDepois.isActive).toBe(false);
    });

    it("duas aplicacoes simultaneas nao duplicam", async () => {
      const [a, b] = await Promise.all([aplicar(), aplicar()]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const categorias = await request(servidor())
        .get(`${api}/registry/categories`)
        .set("Authorization", auth);
      const nomes = categorias.body.map((c: { name: string }) => c.name);
      expect(new Set(nomes).size).toBe(nomes.length);
    });

    it("pacote inexistente responde 404", async () => {
      await request(servidor())
        .post(`${api}/registry/segment-packs/nao-existe/apply`)
        .set("Authorization", auth)
        .expect(404);
    });
  });
});
