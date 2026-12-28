import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, withTenantTransaction, type Database } from "@nexora/core";
import {
  attributeValues,
  attributes,
  productAttributes,
  products,
  units,
} from "../schema/products.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * Atributos e variacoes: o que o BANCO recusa.
 *
 * Cada caso tenta gravar o estado proibido direto, pelo dono das tabelas - o
 * caminho que a aplicacao nao usa, e que a importacao, o SQL a mao e o proximo
 * modulo usam. Se so o servico conferisse, estes casos passariam.
 */
describe("atributos e variacoes", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let unidadeAcme: string;
  let unidadeGlobex: string;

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
    const us = await admin
      .insert(units)
      .values([
        { companyId: acme, code: "UNT", name: "Unidade" },
        { companyId: globex, code: "UNT", name: "Unidade" },
      ])
      .returning();
    unidadeAcme = us[0]!.id;
    unidadeGlobex = us[1]!.id;
  });

  async function produto(empresa: string, sku: string, variantOf?: string): Promise<string> {
    const [p] = await admin
      .insert(products)
      .values({
        companyId: empresa,
        sku,
        name: sku,
        unitId: empresa === acme ? unidadeAcme : unidadeGlobex,
        variantOf: variantOf ?? null,
      })
      .returning();
    return p!.id;
  }

  async function atributo(empresa: string, nome: string): Promise<string> {
    const [a] = await admin
      .insert(attributes)
      .values({ companyId: empresa, name: nome })
      .returning();
    return a!.id;
  }

  async function valor(empresa: string, attributeId: string, texto: string): Promise<string> {
    const [v] = await admin
      .insert(attributeValues)
      .values({ companyId: empresa, attributeId, value: texto })
      .returning();
    return v!.id;
  }

  describe("atributos", () => {
    it("o produto recebe um valor por atributo", async () => {
      const p = await produto(acme, "IMG-1");
      const santo = await atributo(acme, "Santo");
      const aparecida = await valor(acme, santo, "Nossa Senhora Aparecida");
      await admin
        .insert(productAttributes)
        .values({ companyId: acme, productId: p, attributeId: santo, valueId: aparecida });
      const linhas = await admin
        .select()
        .from(productAttributes)
        .where(eq(productAttributes.productId, p));
      expect(linhas).toHaveLength(1);
    });

    it("recusa dois valores do mesmo atributo no mesmo produto", async () => {
      const p = await produto(acme, "IMG-1");
      const tamanho = await atributo(acme, "Tamanho");
      const v20 = await valor(acme, tamanho, "20 cm");
      const v30 = await valor(acme, tamanho, "30 cm");
      await admin
        .insert(productAttributes)
        .values({ companyId: acme, productId: p, attributeId: tamanho, valueId: v20 });
      await expect(
        admin
          .insert(productAttributes)
          .values({ companyId: acme, productId: p, attributeId: tamanho, valueId: v30 }),
      ).rejects.toThrow();
    });

    it("recusa o valor de OUTRO atributo da mesma empresa", async () => {
      // "Material: 30 cm" - valor e atributo sao da Acme, e a RLS aprovaria.
      const p = await produto(acme, "IMG-1");
      const material = await atributo(acme, "Material");
      const tamanho = await atributo(acme, "Tamanho");
      const v30 = await valor(acme, tamanho, "30 cm");
      await expect(
        admin
          .insert(productAttributes)
          .values({ companyId: acme, productId: p, attributeId: material, valueId: v30 }),
      ).rejects.toThrow();
    });

    it("recusa valor de atributo de outra empresa", async () => {
      const santoGlobex = await atributo(globex, "Santo");
      await expect(
        admin
          .insert(attributeValues)
          .values({ companyId: acme, attributeId: santoGlobex, value: "Sao Bento" }),
      ).rejects.toThrow();
    });

    it("recusa vincular produto de outra empresa", async () => {
      const pGlobex = await produto(globex, "IMG-G");
      const santo = await atributo(acme, "Santo");
      const v = await valor(acme, santo, "Sao Jose");
      await expect(
        admin
          .insert(productAttributes)
          .values({ companyId: acme, productId: pGlobex, attributeId: santo, valueId: v }),
      ).rejects.toThrow();
    });

    it("o mesmo valor, com outra caixa, nao entra duas vezes", async () => {
      const material = await atributo(acme, "Material");
      await valor(acme, material, "Resina");
      await expect(valor(acme, material, "resina")).rejects.toThrow();
    });

    it("recusa valor em branco", async () => {
      const material = await atributo(acme, "Material");
      await expect(valor(acme, material, "   ")).rejects.toThrow();
    });

    it("o atributo de uma empresa e invisivel para a outra", async () => {
      await atributo(acme, "Santo");
      const vistos = await withTenantTransaction(db, globex, (tx) => tx.select().from(attributes));
      expect(vistos).toHaveLength(0);
    });

    it("apagar o produto leva os vinculos, e o valor fica", async () => {
      const p = await produto(acme, "IMG-1");
      const santo = await atributo(acme, "Santo");
      const v = await valor(acme, santo, "Sao Bento");
      await admin
        .insert(productAttributes)
        .values({ companyId: acme, productId: p, attributeId: santo, valueId: v });
      await admin.delete(products).where(eq(products.id, p));
      expect(await admin.select().from(productAttributes)).toHaveLength(0);
      expect(await admin.select().from(attributeValues)).toHaveLength(1);
    });

    it("nao apaga valor que algum produto usa", async () => {
      const p = await produto(acme, "IMG-1");
      const santo = await atributo(acme, "Santo");
      const v = await valor(acme, santo, "Sao Bento");
      await admin
        .insert(productAttributes)
        .values({ companyId: acme, productId: p, attributeId: santo, valueId: v });
      await expect(
        admin.delete(attributeValues).where(eq(attributeValues.id, v)),
      ).rejects.toThrow();
    });
  });

  describe("variacoes", () => {
    it("a variacao aponta para o principal", async () => {
      const principal = await produto(acme, "IMG-NSA");
      const v20 = await produto(acme, "IMG-NSA-20", principal);
      const [linha] = await admin.select().from(products).where(eq(products.id, v20));
      expect(linha!.variantOf).toBe(principal);
    });

    it("recusa variacao de variacao", async () => {
      const principal = await produto(acme, "IMG-NSA");
      const v20 = await produto(acme, "IMG-NSA-20", principal);
      await expect(produto(acme, "IMG-NSA-20B", v20)).rejects.toThrow();
    });

    it("recusa tornar variacao um produto que ja tem variacoes", async () => {
      const principal = await produto(acme, "IMG-NSA");
      await produto(acme, "IMG-NSA-20", principal);
      const outro = await produto(acme, "IMG-SJ");
      await expect(
        admin.update(products).set({ variantOf: outro }).where(eq(products.id, principal)),
      ).rejects.toThrow();
    });

    it("recusa o produto como variacao dele mesmo", async () => {
      const p = await produto(acme, "IMG-NSA");
      await expect(
        admin.update(products).set({ variantOf: p }).where(eq(products.id, p)),
      ).rejects.toThrow();
    });

    it("recusa variacao de produto de outra empresa", async () => {
      const daGlobex = await produto(globex, "IMG-G");
      await expect(produto(acme, "IMG-A", daGlobex)).rejects.toThrow();
    });

    it("a regra vale tambem pelo papel da aplicacao", async () => {
      const principal = await produto(acme, "IMG-NSA");
      const v20 = await produto(acme, "IMG-NSA-20", principal);
      await expect(
        withTenantTransaction(db, acme, (tx) =>
          tx.insert(products).values({
            companyId: acme,
            sku: "IMG-X",
            name: "x",
            unitId: unidadeAcme,
            variantOf: v20,
          }),
        ),
      ).rejects.toThrow();
    });
  });
});
