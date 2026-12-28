import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "uuidv7";
import { sql } from "drizzle-orm";
import { companies, motivoDoBanco, type Database } from "@nexora/core";
import {
  createProductSchema,
  listProductsSchema,
  updateProductSchema,
} from "../api/products.dto.js";
import { AttributesService } from "../application/attributes.service.js";
import { PacotesService } from "../application/pacotes.service.js";
import { ProductsService } from "../application/products.service.js";
import { units } from "../schema/products.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * Caracteristicas, variacoes e o pacote do segmento, pelos SERVICOS.
 *
 * `atributos.test.ts` prova o que o banco recusa por SQL direto. Este prova o
 * que o servico promete por cima disso - sempre pelo papel da aplicacao, que
 * esta sujeito a RLS: um servico que lesse fora da transacao com escopo
 * devolveria zero linhas aqui, e nao no teste com superusuario.
 */
describe("servicos de caracteristica e variacao", () => {
  let admin: Database;
  let db: Database;
  let atributos: AttributesService;
  let pacotes: PacotesService;
  let produtos: ProductsService;
  let acme: { companyId: string; userId: string };
  let globex: { companyId: string; userId: string };
  let unidade: string;

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
    atributos = new AttributesService(db);
    pacotes = new PacotesService(db, atributos);
    produtos = new ProductsService(db, atributos);
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    const criadas = await admin
      .insert(companies)
      .values([
        { legalName: "Casa Sao Bento", document: "11111111000111" },
        { legalName: "Globex S/A", document: "22222222000122" },
      ])
      .returning();
    acme = { companyId: criadas[0]!.id, userId: uuidv7() };
    globex = { companyId: criadas[1]!.id, userId: uuidv7() };
    const [u] = await admin
      .insert(units)
      .values({ companyId: acme.companyId, code: "UNT", name: "Unidade" })
      .returning();
    unidade = u!.id;
  });

  function novoProduto(dados: Record<string, unknown>) {
    return createProductSchema.parse({ unitId: unidade, salePrice: "10", ...dados });
  }

  describe("caracteristicas", () => {
    it("cria com valores, sem repetir o que so muda de caixa ou espaco", async () => {
      const criado = await atributos.create(acme, {
        name: "Material",
        position: 0,
        values: ["Resina", "resina", "Gesso"],
      });
      expect(criado.values.map((v) => v.value).sort()).toEqual(["Gesso", "Resina"]);
    });

    it("nome repetido vira conflito, e nao erro de banco", async () => {
      await atributos.create(acme, { name: "Material", position: 0, values: [] });
      await expect(
        atributos.create(acme, { name: "material", position: 1, values: [] }),
      ).rejects.toMatchObject({ status: 409 });
    });

    it("acrescenta, renomeia e desativa valor", async () => {
      const a = await atributos.create(acme, { name: "Tamanho", position: 0, values: ["20 cm"] });
      const comNovo = await atributos.addValue(acme, a.id, "30 cm");
      expect(comNovo.values.map((v) => v.value)).toContain("30 cm");

      const trinta = comNovo.values.find((v) => v.value === "30 cm")!;
      const renomeado = await atributos.updateValue(acme, a.id, trinta.id, { value: "30cm" });
      expect(renomeado.values.find((v) => v.id === trinta.id)?.value).toBe("30cm");

      const desligado = await atributos.updateValue(acme, a.id, trinta.id, { isActive: false });
      expect(desligado.values.find((v) => v.id === trinta.id)?.isActive).toBe(false);

      const renomeAtributo = await atributos.update(acme, a.id, { name: "Altura" });
      expect(renomeAtributo.name).toBe("Altura");
    });

    it("valor repetido no acrescimo vira conflito", async () => {
      const a = await atributos.create(acme, { name: "Tamanho", position: 0, values: ["20 cm"] });
      await expect(atributos.addValue(acme, a.id, "20 CM")).rejects.toMatchObject({
        status: 409,
      });
    });

    it("a outra empresa nao enxerga nem altera", async () => {
      const a = await atributos.create(acme, { name: "Santo", position: 0, values: ["São Bento"] });
      expect(await atributos.list(globex)).toEqual([]);
      await expect(atributos.update(globex, a.id, { name: "x" })).rejects.toMatchObject({
        status: 404,
      });
      await expect(atributos.addValue(globex, a.id, "São José")).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe("o produto com caracteristicas", () => {
    it("cria o valor que faltava e conta o produto nele", async () => {
      const material = await atributos.create(acme, {
        name: "Material",
        position: 0,
        values: ["Resina"],
      });
      const p = await produtos.create(
        acme,
        novoProduto({
          sku: "IMG-01",
          name: "São Bento 30 cm",
          attributes: [{ attributeId: material.id, value: "Madeira" }],
        }),
      );
      expect(p.attributes).toEqual([expect.objectContaining({ value: "Madeira" })]);

      const lista = await atributos.list(acme);
      const madeira = lista[0]!.values.find((v) => v.value === "Madeira")!;
      expect(madeira.productCount).toBe(1);

      const filtrada = await produtos.list(
        acme,
        // O filtro e exato no banco: o produto vem pelo valor, e nao por uma
        // janela de resultados comparada depois.
        listProductsSchema.parse({ attributeValueId: madeira.id }),
      );
      expect(filtrada.items.map((i) => i.id)).toEqual([p.id]);
    });

    it("na edicao, o vazio tira a caracteristica, e o ausente mantem", async () => {
      const material = await atributos.create(acme, {
        name: "Material",
        position: 0,
        values: ["Resina"],
      });
      const p = await produtos.create(
        acme,
        novoProduto({
          sku: "IMG-02",
          name: "São José",
          attributes: [{ attributeId: material.id, value: "Resina" }],
        }),
      );

      const soNome = await produtos.update(
        acme,
        p.id,
        updateProductSchema.parse({ name: "Sao José" }),
      );
      expect(soNome.attributes).toHaveLength(1);

      const semMaterial = await produtos.update(
        acme,
        p.id,
        updateProductSchema.parse({ attributes: [{ attributeId: material.id, value: "" }] }),
      );
      expect(semMaterial.attributes).toEqual([]);
    });

    it("caracteristica de outra empresa e recusada", async () => {
      const deles = await atributos.create(globex, { name: "Material", position: 0, values: [] });
      await expect(
        produtos.create(
          acme,
          novoProduto({
            sku: "IMG-03",
            name: "Terço",
            attributes: [{ attributeId: deles.id, value: "Madeira" }],
          }),
        ),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("variacoes", () => {
    it("monta a familia, e a variacao da variacao e recusada com mensagem", async () => {
      const principal = await produtos.create(acme, novoProduto({ sku: "NSA", name: "Aparecida" }));
      const v20 = await produtos.create(
        acme,
        novoProduto({ sku: "NSA-20", name: "Aparecida 20 cm", variantOf: principal.id }),
      );
      await produtos.create(
        acme,
        novoProduto({ sku: "NSA-30", name: "Aparecida 30 cm", variantOf: principal.id }),
      );

      const familia = await produtos.get(acme, v20.id);
      expect(familia.variantOf).toBe(principal.id);
      expect(familia.variants.map((v) => v.sku).sort()).toEqual(["NSA", "NSA-20", "NSA-30"]);
      expect(familia.variants.find((v) => v.id === principal.id)?.isMain).toBe(true);

      await expect(
        produtos.create(acme, novoProduto({ sku: "NSA-20B", name: "x", variantOf: v20.id })),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("produto sozinho nao tem familia", async () => {
      const p = await produtos.create(acme, novoProduto({ sku: "VELA", name: "Vela 7 dias" }));
      expect((await produtos.get(acme, p.id)).variants).toEqual([]);
    });
  });

  describe("o produto: os outros caminhos", () => {
    it("principal com variacoes nao vira variacao de outro", async () => {
      const a = await produtos.create(acme, novoProduto({ sku: "A", name: "A" }));
      const b = await produtos.create(acme, novoProduto({ sku: "B", name: "B" }));
      await produtos.create(acme, novoProduto({ sku: "A-1", name: "A 1", variantOf: a.id }));

      await expect(
        produtos.update(acme, a.id, updateProductSchema.parse({ variantOf: b.id })),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        produtos.update(acme, b.id, updateProductSchema.parse({ variantOf: b.id })),
      ).rejects.toMatchObject({ status: 400 });
    });

    it("variacao de produto que nao existe, ou de outra empresa, e 404", async () => {
      const deles = await produtos.create(
        globex,
        createProductSchema.parse({
          sku: "G",
          name: "G",
          salePrice: "1",
          unitId: (
            await admin
              .insert(units)
              .values({ companyId: globex.companyId, code: "UNT", name: "Unidade" })
              .returning()
          )[0]!.id,
        }),
      );
      await expect(
        produtos.create(acme, novoProduto({ sku: "X", name: "X", variantOf: deles.id })),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        produtos.create(acme, novoProduto({ sku: "Y", name: "Y", variantOf: uuidv7() })),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("desligar da familia: variantOf vazio volta a ser produto avulso", async () => {
      const a = await produtos.create(acme, novoProduto({ sku: "A", name: "A" }));
      const v = await produtos.create(
        acme,
        novoProduto({ sku: "A-1", name: "A 1", variantOf: a.id }),
      );
      const solto = await produtos.update(
        acme,
        v.id,
        updateProductSchema.parse({ variantOf: "", sku: "A1", barcode: "", unitId: unidade }),
      );
      expect(solto.variantOf).toBeNull();
      expect(solto.sku).toBe("A1");
      expect(solto.variants).toEqual([]);
    });

    it("codigo repetido e conflito; produto e unidade inexistentes, 404", async () => {
      await produtos.create(acme, novoProduto({ sku: "DUP", name: "Um" }));
      await expect(
        produtos.create(acme, novoProduto({ sku: "DUP", name: "Dois" })),
      ).rejects.toMatchObject({ status: 409 });
      await expect(produtos.get(acme, uuidv7())).rejects.toMatchObject({ status: 404 });
      await expect(
        produtos.update(acme, uuidv7(), updateProductSchema.parse({ name: "x" })),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        produtos.create(acme, novoProduto({ sku: "U", name: "U", unitId: uuidv7() })),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("a lista filtra por palavra, por codigo exato e por tipo", async () => {
      await produtos.create(
        { ...acme, ipAddress: "127.0.0.1" },
        novoProduto({ sku: "TER-01", name: "Terço de madeira", barcode: "7891234567895" }),
      );
      await produtos.create(acme, novoProduto({ sku: "VEL-01", name: "Vela 7 dias" }));

      const porPalavra = await produtos.list(acme, listProductsSchema.parse({ q: "terco" }));
      expect(porPalavra.items.map((i) => i.sku)).toEqual(["TER-01"]);
      const porCodigo = await produtos.list(
        acme,
        listProductsSchema.parse({ code: "7891234567895" }),
      );
      expect(porCodigo.items.map((i) => i.sku)).toEqual(["TER-01"]);
      const porTipo = await produtos.list(acme, listProductsSchema.parse({ kind: "service" }));
      expect(porTipo.total).toBe(0);
    });
  });

  describe("o teto de desconto do produto", () => {
    it("grava um tipo, troca para o outro e limpa o anterior, e tira", async () => {
      const p = await produtos.create(
        acme,
        novoProduto({ sku: "IMG-30", name: "Imagem", maxDiscountAmount: "15" }),
      );
      expect(Number((await produtos.get(acme, p.id)).maxDiscountAmount)).toBe(15);

      await produtos.update(acme, p.id, updateProductSchema.parse({ maxDiscountPercent: "10" }));
      const trocado = await produtos.get(acme, p.id);
      expect(Number(trocado.maxDiscountPercent)).toBe(10);
      expect(trocado.maxDiscountAmount).toBeNull();

      await produtos.update(acme, p.id, updateProductSchema.parse({ maxDiscountAmount: "2" }));
      const deVolta = await produtos.get(acme, p.id);
      expect(deVolta.maxDiscountPercent).toBeNull();
      expect(Number(deVolta.maxDiscountAmount)).toBe(2);

      await produtos.update(
        acme,
        p.id,
        updateProductSchema.parse({ maxDiscountPercent: "", maxDiscountAmount: "" }),
      );
      const sem = await produtos.get(acme, p.id);
      expect(sem.maxDiscountPercent).toBeNull();
      expect(sem.maxDiscountAmount).toBeNull();
    });

    it("os dois tipos juntos sao recusados na borda e no banco", async () => {
      expect(
        createProductSchema.safeParse({
          unitId: unidade,
          sku: "X",
          name: "X",
          maxDiscountPercent: "5",
          maxDiscountAmount: "1",
        }).success,
      ).toBe(false);
      expect(
        createProductSchema.safeParse({
          unitId: unidade,
          sku: "X",
          name: "X",
          maxDiscountPercent: "101",
        }).success,
      ).toBe(false);

      const p = await produtos.create(acme, novoProduto({ sku: "VEL-7", name: "Vela" }));
      const erro = await admin
        .execute(
          sql`UPDATE registry_products SET max_discount_percent = 5, max_discount_amount = 1 WHERE id = ${p.id}`,
        )
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(motivoDoBanco(erro)).toMatch(/registry_products_teto_check/);
    });
  });

  describe("o pacote de artigos religiosos", () => {
    it("aplica uma vez, e a segunda nao acrescenta nada", async () => {
      expect(pacotes.list().map((p) => p.id)).toContain("artigos-religiosos");

      const primeira = await pacotes.apply(acme, "artigos-religiosos");
      expect(primeira.categoriesCreated).toBeGreaterThan(0);
      expect(primeira.attributesCreated).toBeGreaterThan(0);
      expect(primeira.valuesCreated).toBeGreaterThan(0);

      const segunda = await pacotes.apply(acme, "artigos-religiosos");
      expect(segunda).toMatchObject({
        categoriesCreated: 0,
        attributesCreated: 0,
        valuesCreated: 0,
      });

      // So para a empresa que aplicou.
      expect(await atributos.list(globex)).toEqual([]);
    });

    it("nao renomeia o que a loja ja mudou: so acrescenta o que falta", async () => {
      await atributos.create(acme, { name: "Material", position: 9, values: ["Pedra-sabão"] });
      await pacotes.apply(acme, "artigos-religiosos");

      const material = (await atributos.list(acme)).find((a) => a.name === "Material")!;
      expect(material.position).toBe(9);
      expect(material.values.map((v) => v.value)).toContain("Pedra-sabão");
      expect(material.values.length).toBeGreaterThan(1);
    });

    it("pacote que nao existe e 404", async () => {
      await expect(pacotes.apply(acme, "nao-existe")).rejects.toMatchObject({ status: 404 });
    });
  });
});
