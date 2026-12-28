import { branches, companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * A encomenda: pedido confirmado, sinal recebido antes, data prometida - e, na
 * entrega, o titulo a receber nascendo com o sinal ja baixado.
 *
 * E o teste que prova a cadeia Vendas -> Financeiro pela porta: o modulo de
 * Vendas nao conhece o Financeiro, e um fio solto na ponte da aplicacao so
 * aparece aqui.
 */
describe("encomenda com sinal, de ponta a ponta", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let branchId: string;
  let cliente: string;
  let produto: string;
  let deposito: string;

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

    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    auth = `Bearer ${body.accessToken}`;

    for (const moduleId of ["registry", "inventory", "sales", "finance"]) {
      await h.db.insert(companyModules).values({
        companyId,
        moduleId,
        isActive: true,
        activatedAt: new Date(),
      });
    }
  });

  /** O cenario do criterio: cliente, produto com preco, deposito com saldo. */
  async function prepararCatalogo(): Promise<void> {
    const parceiro = await request(h.app.getHttpServer())
      .post(`${api}/registry/partners`)
      .set("Authorization", auth)
      .send({
        roles: ["customer"],
        personType: "company",
        legalName: "Padaria Central LTDA",
        document: "11222333000181",
      })
      .expect(201);
    cliente = parceiro.body.id;

    const unidade = await request(h.app.getHttpServer())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UNT", name: "Unidade", decimals: 0 })
      .expect(201);

    const item = await request(h.app.getHttpServer())
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({ sku: "ARR-005", name: "Arroz 5kg", unitId: unidade.body.id, salePrice: "27.90" })
      .expect(201);
    produto = item.body.id;

    const cd = await request(h.app.getHttpServer())
      .post(`${api}/inventory/warehouses`)
      .set("Authorization", auth)
      .send({ branchId, code: "CD", name: "Central", isDefault: true })
      .expect(201);
    deposito = cd.body.id;

    await request(h.app.getHttpServer())
      .post(`${api}/inventory/moves`)
      .set("Authorization", auth)
      .send({
        warehouseId: deposito,
        productId: produto,
        kind: "in",
        quantity: "100",
        unitCost: "21.10",
      })
      .expect(201);
  }

  const criarVenda = (corpo: Record<string, unknown> = {}) =>
    request(h.app.getHttpServer())
      .post(`${api}/sales/orders`)
      .set("Authorization", auth)
      .send({
        branchId,
        customerId: cliente,
        warehouseId: deposito,
        items: [{ productId: produto, quantity: "3" }],
        ...corpo,
      });

  const mover = (id: string, to: string, reason?: string) =>
    request(h.app.getHttpServer())
      .post(`${api}/sales/orders/${id}/transitions`)
      .set("Authorization", auth)
      .send({ to, ...(reason ? { reason } : {}) });

  const saldo = async (): Promise<string> => {
    const res = await request(h.app.getHttpServer())
      .get(`${api}/inventory/balances?productId=${produto}`)
      .set("Authorization", auth)
      .expect(200);
    return res.body.items[0]?.quantity ?? "0";
  };

  async function contasPadrao(): Promise<void> {
    const plano = async (code: string, name: string, kind: string) => {
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/finance/accounts`)
        .set("Authorization", auth)
        .send({ code, name, kind, isPostable: true })
        .expect(201);
      return body.id;
    };
    const clientes = await plano("1.02", "Clientes", "asset");
    const caixa = await plano("1.01", "Caixa", "asset");
    const receitaDeVendas = await plano("3.01", "Receita de vendas", "revenue");
    await request(h.app.getHttpServer())
      .post(`${api}/finance/preferences/accounts`)
      .set("Authorization", auth)
      .send({ clientes, caixa, receitaDeVendas })
      .expect(200);
  }

  const sinal = (id: string, amount: string, method = "pix") =>
    request(h.app.getHttpServer())
      .post(`${api}/sales/orders/${id}/deposits`)
      .set("Authorization", auth)
      .send({ amount, method });

  const titulos = async () =>
    (
      await request(h.app.getHttpServer())
        .get(`${api}/finance/documents`)
        .set("Authorization", auth)
        .query({ kind: "receivable" })
        .expect(200)
    ).body.items;

  it("a encomenda entregue gera o titulo com o sinal ja baixado", async () => {
    await prepararCatalogo();
    await contasPadrao();

    // 3 x 27,90 = 83,70.
    const venda = await criarVenda({ expectedDate: "2027-01-15" }).expect(201);
    expect(venda.body.expectedDate).toBe("2027-01-15");

    // Orcamento nao recebe sinal: nao e compromisso de ninguem.
    const cedo = await sinal(venda.body.id, "30.00").expect(400);
    expect(cedo.body.message).toMatch(/Confirme o orçamento/);

    await mover(venda.body.id, "confirmed").expect(201);
    await sinal(venda.body.id, "30.00", "cash").expect(201);
    const depois = await sinal(venda.body.id, "20.00").expect(201);
    expect(depois.body.depositTotal).toBe("50.000000");
    expect(depois.body.saldoAPagar).toBe("33.700000");
    expect(depois.body.sinais).toHaveLength(2);

    // Passar do total e recusado com mensagem, e nao com 500.
    const demais = await sinal(venda.body.id, "40.00").expect(400);
    expect(demais.body.message).toMatch(/passa do total/);

    // Na lista de encomendas, com o que falta pagar.
    const lista = await request(h.app.getHttpServer())
      .get(`${api}/sales/orders?encomendas=true`)
      .set("Authorization", auth)
      .expect(200);
    expect(lista.body.items.map((v: { id: string }) => v.id)).toEqual([venda.body.id]);
    expect(lista.body.items[0].depositTotal).toBe("50.000000");

    // Entregar a encomenda baixa o estoque como qualquer venda: o sinal nao
    // muda o caminho da mercadoria.
    const antes = Number(await saldo());
    await mover(venda.body.id, "fulfilled").expect(201);
    expect(Number(await saldo())).toBe(antes - 3);

    // Entregue, sai da lista de encomendas em aberto.
    const vazia = await request(h.app.getHttpServer())
      .get(`${api}/sales/orders?encomendas=true`)
      .set("Authorization", auth)
      .expect(200);
    expect(vazia.body.items).toEqual([]);

    // O titulo e do TOTAL, e ja nasce com o sinal baixado: o cliente deve so
    // o que falta - e nao o que ja pagou.
    const [titulo] = await titulos();
    expect(titulo.amount).toBe("83.700000");
    expect(titulo.openAmount).toBe("33.700000");
  });

  it("sem conta de caixa, a venda com sinal NAO emite titulo cheio", async () => {
    // Um titulo cheio cobraria do cliente o que ele ja pagou. Sem titulo, o
    // doctor financeiro acha a venda - falha visivel.
    await prepararCatalogo();
    const venda = await criarVenda().expect(201);
    await mover(venda.body.id, "confirmed").expect(201);
    await sinal(venda.body.id, "10.00").expect(201);
    await mover(venda.body.id, "fulfilled").expect(201);
    expect(await titulos()).toHaveLength(0);
  });

  it("devolver o sinal exige gerencia, e nao passa do que entrou", async () => {
    await prepararCatalogo();
    const venda = await criarVenda().expect(201);
    await mover(venda.body.id, "confirmed").expect(201);
    await sinal(venda.body.id, "10.00").expect(201);

    const devolver = (amount: string) =>
      request(h.app.getHttpServer())
        .post(`${api}/sales/orders/${venda.body.id}/deposit-refunds`)
        .set("Authorization", auth)
        .send({ amount, method: "cash" });
    const demais = await devolver("11.00").expect(400);
    expect(demais.body.message).toMatch(/passa do sinal/);
    const ok = await devolver("10.00").expect(201);
    expect(ok.body.depositTotal).toBe("0.000000");

    const operador = await seedUser(h.db, { role: "operator", companyId });
    const login = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: operador.email, password: operador.password })
      .expect(200);
    await request(h.app.getHttpServer())
      .post(`${api}/sales/orders/${venda.body.id}/deposit-refunds`)
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .send({ amount: "1.00", method: "cash" })
      .expect(403);
  });

  it("a data prometida muda no pedido confirmado, e recusa data que nao existe", async () => {
    await prepararCatalogo();
    const venda = await criarVenda().expect(201);
    await mover(venda.body.id, "confirmed").expect(201);
    const prazo = (expectedDate: string) =>
      request(h.app.getHttpServer())
        .put(`${api}/sales/orders/${venda.body.id}/expected-date`)
        .set("Authorization", auth)
        .send({ expectedDate });
    const mudou = await prazo("2027-02-10").expect(200);
    expect(mudou.body.expectedDate).toBe("2027-02-10");
    await prazo("2027-02-30").expect(400);
    const limpo = await prazo("").expect(200);
    expect(limpo.body.expectedDate).toBeNull();
  });
});
