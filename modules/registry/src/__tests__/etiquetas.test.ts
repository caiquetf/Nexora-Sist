import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "uuidv7";
import { sql } from "drizzle-orm";
import { companies, withTenantTransaction, type Database } from "@nexora/core";
import { alterarItemDaFilaSchema, incluirNaFilaSchema } from "../api/etiquetas.dto.js";
import { EtiquetasService } from "../application/etiquetas.service.js";
import {
  attributeValues,
  attributes,
  productAttributes,
  products,
  units,
} from "../schema/products.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * A fila de etiquetas: soma, ordem, tamanho - e o que o banco recusa, por SQL
 * direto e pelo papel da aplicacao, sujeito a RLS.
 */
describe("fila de etiquetas", () => {
  let admin: Database;
  let db: Database;
  let fila: EtiquetasService;
  let acme: { companyId: string; userId: string };
  let globex: { companyId: string; userId: string };
  let terco: string;
  let camiseta: string;
  let alheio: string;

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
    fila = new EtiquetasService(db);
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
    const [ua, ug] = await admin
      .insert(units)
      .values([
        { companyId: acme.companyId, code: "UNT", name: "Unidade" },
        { companyId: globex.companyId, code: "UNT", name: "Unidade" },
      ])
      .returning();
    const prods = await admin
      .insert(products)
      .values([
        {
          companyId: acme.companyId,
          sku: "TER-01",
          name: "Terco de Cristal Azul",
          labelName: "Terco Cristal",
          barcode: "1000000000016",
          unitId: ua!.id,
          salePrice: "29.90",
        },
        {
          companyId: acme.companyId,
          sku: "CAM-01",
          name: "Camiseta Sao Jorge",
          unitId: ua!.id,
          salePrice: "60",
        },
        { companyId: globex.companyId, sku: "X-1", name: "Alheio", unitId: ug!.id },
      ])
      .returning();
    terco = prods[0]!.id;
    camiseta = prods[1]!.id;
    alheio = prods[2]!.id;

    // "Tamanho: G" na camiseta, com o nome do atributo em outra caixa e com
    // espaco: o sistema le o atributo da loja como ela o cadastrou.
    const [atributo] = await admin
      .insert(attributes)
      .values({ companyId: acme.companyId, name: " TAMANHO " })
      .returning();
    const [valor] = await admin
      .insert(attributeValues)
      .values({ companyId: acme.companyId, attributeId: atributo!.id, value: "G" })
      .returning();
    await admin.insert(productAttributes).values({
      companyId: acme.companyId,
      productId: camiseta,
      attributeId: atributo!.id,
      valueId: valor!.id,
    });
  });

  it("inclui na ordem, com o nome da etiqueta e o tamanho; o mesmo produto e modelo soma", async () => {
    await fila.incluir(acme, { items: [{ productId: terco, quantity: 3, model: "produto" }] });
    await fila.incluir(acme, { items: [{ productId: camiseta, quantity: 2, model: "roupa" }] });
    const itens = await fila.incluir(acme, {
      items: [
        { productId: terco, quantity: 4, model: "produto" },
        // Outro modelo do mesmo produto e outra linha.
        { productId: terco, quantity: 1, model: "roupa" },
      ],
    });
    expect(itens.map((i) => [i.sku, i.model, i.quantity])).toEqual([
      ["TER-01", "produto", 7],
      ["CAM-01", "roupa", 2],
      ["TER-01", "roupa", 1],
    ]);
    expect(itens[0]).toMatchObject({
      labelName: "Terco Cristal",
      barcode: "1000000000016",
      salePrice: "29.900000",
      size: null,
    });
    // Sem nome de etiqueta, vale o nome do produto.
    expect(itens[1]).toMatchObject({ labelName: "Camiseta Sao Jorge", size: "G" });
    // A fila e da empresa: outra empresa nao ve nada.
    expect(await fila.listar(globex)).toEqual([]);
  });

  it("muda quantidade e modelo, remove e limpa; o mesmo modelo duas vezes e conflito", async () => {
    const [a, b] = await fila.incluir(acme, {
      items: [
        { productId: terco, quantity: 1, model: "produto" },
        { productId: terco, quantity: 1, model: "roupa" },
      ],
    });
    expect((await fila.alterar(acme, a!.id, { quantity: 12 }))[0]!.quantity).toBe(12);
    await expect(fila.alterar(acme, b!.id, { model: "produto" })).rejects.toMatchObject({
      status: 409,
    });
    // Item de outra empresa e "nao esta na fila", e nao alteracao calada.
    await expect(fila.alterar(globex, a!.id, { quantity: 2 })).rejects.toMatchObject({
      status: 404,
    });
    expect(await fila.remover(acme, b!.id)).toHaveLength(1);
    expect(await fila.limpar(acme)).toEqual([]);
    expect(await fila.listar(acme)).toEqual([]);
  });

  it("recusa produto de outra empresa, e somar além de 999", async () => {
    await expect(
      fila.incluir(acme, { items: [{ productId: alheio, quantity: 1, model: "produto" }] }),
    ).rejects.toMatchObject({ status: 404 });
    await fila.incluir(acme, { items: [{ productId: terco, quantity: 999, model: "produto" }] });
    await expect(
      fila.incluir(acme, { items: [{ productId: terco, quantity: 1, model: "produto" }] }),
    ).rejects.toMatchObject({ status: 400 });
    // A recusa desfez tudo: a fila continua com o que tinha.
    expect((await fila.listar(acme))[0]!.quantity).toBe(999);
  });

  it("o banco recusa por fora da aplicação: outra empresa, quantidade e modelo inválidos", async () => {
    const tentar = (empresa: string, produto: string, qtd: number, modelo: string) =>
      withTenantTransaction(db, empresa, (tx) =>
        tx.execute(sql`
          INSERT INTO registry_label_queue (id, company_id, product_id, quantity, model)
          VALUES (${uuidv7()}, ${empresa}, ${produto}, ${qtd}, ${modelo})
        `),
      );
    // O produto e da Globex; a linha, da Acme. A FK simples aprovaria.
    await expect(tentar(acme.companyId, alheio, 1, "produto")).rejects.toThrow();
    await expect(tentar(acme.companyId, terco, 0, "produto")).rejects.toThrow();
    await expect(tentar(acme.companyId, terco, 1000, "produto")).rejects.toThrow();
    await expect(tentar(acme.companyId, terco, 1, "bolsa")).rejects.toThrow();
    // Escrever na fila de outra empresa: a RLS recusa.
    await expect(tentar(globex.companyId, terco, 1, "produto")).rejects.toThrow();
    // E o produto removido some da fila junto.
    await tentar(acme.companyId, terco, 2, "produto");
    await admin.execute(sql`DELETE FROM registry_products WHERE id = ${terco}`);
    expect(await fila.listar(acme)).toEqual([]);
  });

  it("a entrada só aceita inteiro de 1 a 999, e no máximo 200 linhas", () => {
    const id = uuidv7();
    for (const q of [0, 1000, 2.5, "3"]) {
      expect(
        incluirNaFilaSchema.safeParse({ items: [{ productId: id, quantity: q }] }).success,
      ).toBe(false);
    }
    // Sem modelo, fica sem: quem decide e a ficha do produto, no servico.
    expect(
      incluirNaFilaSchema.parse({ items: [{ productId: id, quantity: 3 }] }).items[0]!.model,
    ).toBeUndefined();
    const muitos = Array.from({ length: 201 }, () => ({ productId: id, quantity: 1 }));
    expect(incluirNaFilaSchema.safeParse({ items: muitos }).success).toBe(false);
    expect(alterarItemDaFilaSchema.safeParse({}).success).toBe(false);
  });

  it("sem modelo, a linha entra com o tipo de etiqueta da ficha; limpar um tipo deixa o outro", async () => {
    await admin.execute(
      sql`UPDATE registry_products SET label_model = 'roupa' WHERE id = ${camiseta}`,
    );
    const itens = await fila.incluir(acme, {
      items: [
        { productId: terco, quantity: 2 },
        { productId: camiseta, quantity: 3 },
      ],
    });
    expect(itens.map((i) => [i.sku, i.model])).toEqual([
      ["TER-01", "produto"],
      ["CAM-01", "roupa"],
    ]);
    // Impressas as de roupa, so elas saem da fila.
    const restou = await fila.limpar(acme, { model: "roupa" });
    expect(restou.map((i) => i.sku)).toEqual(["TER-01"]);
    expect(await fila.limpar(acme)).toEqual([]);
  });

  it("o banco recusa tipo de etiqueta inválido na ficha", async () => {
    await expect(
      admin.execute(sql`UPDATE registry_products SET label_model = 'bolsa' WHERE id = ${terco}`),
    ).rejects.toThrow();
  });
});
