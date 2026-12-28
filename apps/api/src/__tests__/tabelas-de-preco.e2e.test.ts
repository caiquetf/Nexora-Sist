import { branches, companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Tabela de preco, de Cadastros ate o pedido.
 *
 * O preco da paroquia e resolvido em Cadastros e chega a Vendas pela porta do
 * catalogo: Vendas nao sabe que tabela existe. Um fio solto na ponte da
 * aplicacao - o cliente que nao vai junto, a tabela lida fora da transacao -
 * so aparece aqui, como pedido saindo pelo preco de balcao.
 */
describe("tabela de preco, de ponta a ponta", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let branchId: string;
  let cliente: string;
  let terco: string;
  let imagem: string;

  const http = () => request(h.app.getHttpServer());

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    const user = await seedUser(h.db, { role: "owner" });
    companyId = user.companyId;
    const [filial] = await h.db
      .insert(branches)
      .values({ companyId, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    branchId = filial!.id;

    const { body } = await http()
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    auth = `Bearer ${body.accessToken}`;

    for (const moduleId of ["registry", "inventory", "sales"]) {
      await h.db
        .insert(companyModules)
        .values({ companyId, moduleId, isActive: true, activatedAt: new Date() });
    }

    const parceiro = await http()
      .post(`${api}/registry/partners`)
      .set("Authorization", auth)
      .send({
        roles: ["customer"],
        personType: "company",
        legalName: "Paroquia Sao Jose",
        document: "11222333000181",
      })
      .expect(201);
    cliente = parceiro.body.id;

    const unidade = await http()
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UNT", name: "Unidade", decimals: 0 })
      .expect(201);
    const produto = (sku: string, salePrice: string) =>
      http()
        .post(`${api}/registry/products`)
        .set("Authorization", auth)
        .send({ sku, name: sku, unitId: unidade.body.id, salePrice })
        .expect(201)
        .then((r) => r.body.id as string);
    terco = await produto("TER-01", "29.90");
    imagem = await produto("IMG-30", "150.00");
  });

  const orcamento = (items: Record<string, unknown>[]) =>
    http()
      .post(`${api}/sales/orders`)
      .set("Authorization", auth)
      .send({ branchId, customerId: cliente, items })
      .expect(201);

  const precoDe = (venda: { items: { productId: string; unitPrice: string }[] }, id: string) =>
    Number(venda.items.find((i) => i.productId === id)!.unitPrice);

  async function tabelaDaParoquia(): Promise<string> {
    const t = await http()
      .post(`${api}/registry/price-tables`)
      .set("Authorization", auth)
      .send({ name: "Paróquias", adjustmentPercent: "-10" })
      .expect(201);
    await http()
      .put(`${api}/registry/price-tables/${t.body.id}/items/${terco}`)
      .set("Authorization", auth)
      .send({ price: "12.00" })
      .expect(200);
    await http()
      .put(`${api}/registry/partners/${cliente}/price-table`)
      .set("Authorization", auth)
      .send({ priceTableId: t.body.id })
      .expect(200);
    return t.body.id;
  }

  it("o orcamento do cliente com tabela sai pelo preco dele: fixo onde ha, ajuste no resto", async () => {
    await tabelaDaParoquia();

    const venda = await orcamento([
      { productId: terco, quantity: "10" },
      { productId: imagem, quantity: "1" },
    ]);
    expect(precoDe(venda.body, terco)).toBe(12);
    expect(precoDe(venda.body, imagem)).toBe(135);
    expect(Number(venda.body.total)).toBe(255);

    // A ficha do cliente diz qual tabela ele usa.
    const ficha = await http()
      .get(`${api}/registry/partners/${cliente}`)
      .set("Authorization", auth)
      .expect(200);
    expect(ficha.body.priceTableId).toEqual(expect.any(String));
  });

  it("preco digitado no item continua vencendo a tabela", async () => {
    await tabelaDaParoquia();
    const venda = await orcamento([{ productId: terco, quantity: "1", unitPrice: "20" }]);
    expect(precoDe(venda.body, terco)).toBe(20);
  });

  it("o documento congela o preco: mudar a tabela depois nao mexe no orcamento feito", async () => {
    const tabela = await tabelaDaParoquia();
    const venda = await orcamento([{ productId: imagem, quantity: "1" }]);

    await http()
      .patch(`${api}/registry/price-tables/${tabela}`)
      .set("Authorization", auth)
      .send({ adjustmentPercent: "-50" })
      .expect(200);

    const lida = await http()
      .get(`${api}/sales/orders/${venda.body.id}`)
      .set("Authorization", auth)
      .expect(200);
    expect(precoDe(lida.body, imagem)).toBe(135);
  });

  it("tabela desativada: o cliente volta ao preco de venda", async () => {
    const tabela = await tabelaDaParoquia();
    await http()
      .patch(`${api}/registry/price-tables/${tabela}`)
      .set("Authorization", auth)
      .send({ isActive: false })
      .expect(200);

    const venda = await orcamento([{ productId: terco, quantity: "1" }]);
    expect(precoDe(venda.body, terco)).toBe(29.9);
  });

  it("operador cadastra cliente, mas nao escolhe a tabela dele nem mexe em tabela", async () => {
    const tabela = await tabelaDaParoquia();
    const operador = await seedUser(h.db, { role: "operator", companyId });
    const login = await http()
      .post(`${api}/auth/login`)
      .send({ email: operador.email, password: operador.password })
      .expect(200);
    const dele = `Bearer ${login.body.accessToken}`;

    // Ver, pode: quem vende precisa saber o preco da paroquia.
    await http().get(`${api}/registry/price-tables`).set("Authorization", dele).expect(200);

    // Dar a tabela de revenda a um cliente e dar desconto.
    await http()
      .put(`${api}/registry/partners/${cliente}/price-table`)
      .set("Authorization", dele)
      .send({ priceTableId: null })
      .expect(403);
    await http()
      .patch(`${api}/registry/price-tables/${tabela}`)
      .set("Authorization", dele)
      .send({ adjustmentPercent: "-90" })
      .expect(403);

    // E o PATCH do parceiro, que o operador PODE usar, ignora a tabela: o campo
    // nao existe no corpo dele.
    await http()
      .patch(`${api}/registry/partners/${cliente}`)
      .set("Authorization", dele)
      .send({ priceTableId: null, notes: "liga antes" })
      .expect((r) => expect([200, 400]).toContain(r.status));
    const ficha = await http()
      .get(`${api}/registry/partners/${cliente}`)
      .set("Authorization", auth)
      .expect(200);
    expect(ficha.body.priceTableId).toBe(tabela);
  });

  it("percentual com virgula e recusado, e nao lido pela metade", async () => {
    await http()
      .post(`${api}/registry/price-tables`)
      .set("Authorization", auth)
      .send({ name: "Revenda", adjustmentPercent: "-10,5" })
      .expect(400);
    await http()
      .post(`${api}/registry/price-tables`)
      .set("Authorization", auth)
      .send({ name: "Revenda", adjustmentPercent: "-100" })
      .expect(400);
  });
});
