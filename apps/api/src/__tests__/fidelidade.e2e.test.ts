import { branches, companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Cartao fidelidade, pela API: do caixa ao cartao.
 *
 * A regra da loja: um selo a cada R$ 100 NA MESMA compra (R$ 150 e um selo, sem
 * guardar os R$ 50), 10 selos valem R$ 150 em produtos, usados numa compra so,
 * e o que sobrar se perde. Desconto de Pix/dinheiro OU selo.
 */
describe("cartao fidelidade", () => {
  let h: Harness;
  let dono: string;
  let companyId: string;
  let branchId: string;
  let maria: string;
  let deposito: string;
  let terminal: string;
  let sessao: string;

  const http = () => request(h.app.getHttpServer());

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    const owner = await seedUser(h.db, { role: "owner" });
    companyId = owner.companyId;
    const [filial] = await h.db
      .insert(branches)
      .values({ companyId, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    branchId = filial!.id;
    const entrada = await http()
      .post(`${api}/auth/login`)
      .send({ email: owner.email, password: owner.password })
      .expect(200);
    dono = `Bearer ${entrada.body.accessToken}`;
    for (const moduleId of ["registry", "inventory", "sales", "pos", "finance"]) {
      await h.db
        .insert(companyModules)
        .values({ companyId, moduleId, isActive: true, activatedAt: new Date() });
    }

    const parceiro = (legalName: string) =>
      http()
        .post(`${api}/registry/partners`)
        .set("Authorization", dono)
        .send({ roles: ["customer"], personType: "individual", legalName })
        .expect(201)
        .then((r) => r.body.id as string);
    const consumidor = await parceiro("Consumidor");
    maria = await parceiro("Maria");

    const unidade = await http()
      .post(`${api}/registry/units`)
      .set("Authorization", dono)
      .send({ code: "UNT", name: "Unidade", decimals: 0 })
      .expect(201);
    await http()
      .post(`${api}/registry/products`)
      .set("Authorization", dono)
      .send({ sku: "TER-50", name: "Terço", unitId: unidade.body.id, salePrice: "50.00" })
      .expect(201)
      .then(async (p) => {
        const cd = await http()
          .post(`${api}/inventory/warehouses`)
          .set("Authorization", dono)
          .send({ branchId, code: "LOJA", name: "Loja", isDefault: true })
          .expect(201);
        deposito = cd.body.id;
        await http()
          .post(`${api}/inventory/moves`)
          .set("Authorization", dono)
          .send({
            warehouseId: deposito,
            productId: p.body.id,
            kind: "in",
            quantity: "500",
            unitCost: "20",
          })
          .expect(201);
      });

    const t = await http()
      .post(`${api}/pos/terminals`)
      .set("Authorization", dono)
      .send({ branchId, code: "CX1", name: "Caixa 1", warehouseId: deposito })
      .expect(201);
    terminal = t.body.id;
    await http()
      .put(`${api}/pos/settings`)
      .set("Authorization", dono)
      .send({ defaultCustomerId: consumidor })
      .expect(200);
    const aberta = await http()
      .post(`${api}/pos/sessions`)
      .set("Authorization", dono)
      .send({ terminalId: terminal, openingAmount: "100.00" })
      .expect(201);
    sessao = aberta.body.id;
  });

  const ligar = (extra: Record<string, unknown> = {}) =>
    http()
      .put(`${api}/sales/loyalty/program`)
      .set("Authorization", dono)
      .send({
        isActive: true,
        stepAmount: "100",
        stampsForReward: 10,
        rewardAmount: "150",
        ...extra,
      });

  /** `quantidade` tercos de R$ 50. */
  const vender = (quantidade: number, corpo: Record<string, unknown> = {}) =>
    http()
      .post(`${api}/pos/sessions/${sessao}/sales`)
      .set("Authorization", dono)
      .send({
        items: [{ codigo: "TER-50", quantity: String(quantidade) }],
        payments: [{ method: "cash", amount: String(quantidade * 50) }],
        ...corpo,
      });

  async function selos(customerId = maria): Promise<number> {
    const { body } = await http()
      .get(`${api}/sales/loyalty/cards/${customerId}`)
      .set("Authorization", dono)
      .expect(200);
    return body.stamps;
  }

  it("desligado, a venda acontece e nao da selo", async () => {
    await vender(4, { customerId: maria }).expect(201);
    expect(await selos()).toBe(0);
  });

  it("um selo a cada 100 NA MESMA compra, sem guardar a fracao", async () => {
    await ligar().expect(200);
    await vender(1, { customerId: maria }).expect(201); // 50: nada
    expect(await selos()).toBe(0);
    await vender(3, { customerId: maria }).expect(201); // 150: um, e os 50 nao ficam
    expect(await selos()).toBe(1);
    await vender(4, { customerId: maria }).expect(201); // 200: dois
    expect(await selos()).toBe(3);

    const livro = await http()
      .get(`${api}/sales/loyalty/cards/${maria}/entries`)
      .set("Authorization", dono)
      .expect(200);
    expect(livro.body.map((l: { stamps: number }) => l.stamps)).toEqual([2, 1]);
  });

  it("cliente nao identificado nao junta selo no consumidor padrao", async () => {
    await ligar().expect(200);
    await vender(10).expect(201);
    const lista = await http()
      .get(`${api}/sales/loyalty/cards`)
      .set("Authorization", dono)
      .expect(200);
    expect(lista.body.items).toHaveLength(0);
  });

  it("desconto de Pix OU selo", async () => {
    await ligar().expect(200);
    await http()
      .put(`${api}/sales/discount-policy/payment`)
      .set("Authorization", dono)
      .send({ paymentDiscountPercent: "10", paymentDiscountMethods: ["pix"] })
      .expect(200);
    await vender(4, {
      customerId: maria,
      paymentDiscount: true,
      payments: [{ method: "pix", amount: "180" }],
    }).expect(201);
    expect(await selos()).toBe(0);
  });

  it("o premio: numa compra so, o resto se perde, e o cartao zera", async () => {
    await ligar().expect(200);
    await vender(20, { customerId: maria }).expect(201); // 1000: dez selos
    expect(await selos()).toBe(10);

    // Compra de 100 com o premio de 150: paga zero, sem forma de pagamento, e
    // os 50 que sobraram do premio NAO ficam guardados.
    const cupom = await vender(2, {
      customerId: maria,
      useLoyaltyReward: true,
      payments: [],
    }).expect(201);
    expect(cupom.body.total).toBe("0.000000");
    expect(cupom.body.premio).toBe("100.000000");
    expect(await selos()).toBe(0);

    // Sem selo, o premio e recusado - e nada e gravado.
    const antes = await http().get(`${api}/sales/orders`).set("Authorization", dono);
    const recusa = await vender(4, { customerId: maria, useLoyaltyReward: true }).expect(400);
    expect(recusa.body.message).toMatch(/tem 0 selo/);
    const depois = await http().get(`${api}/sales/orders`).set("Authorization", dono);
    expect(depois.body.total).toBe(antes.body.total);
  });

  it("premio numa compra maior: abate 150, e o que se paga ainda pode dar selo", async () => {
    await ligar().expect(200);
    await vender(20, { customerId: maria }).expect(201);
    // 300 - 150 = 150 pagos: um selo novo.
    const cupom = await vender(6, {
      customerId: maria,
      useLoyaltyReward: true,
      payments: [{ method: "cash", amount: "150" }],
    }).expect(201);
    expect(cupom.body.total).toBe("150.000000");
    expect(await selos()).toBe(1);

    const venda = await http()
      .get(`${api}/sales/orders/${cupom.body.saleId}`)
      .set("Authorization", dono)
      .expect(200);
    expect(venda.body.loyaltyDiscount).toBe("150.000000");
  });

  it("o premio exige cliente identificado", async () => {
    await ligar().expect(200);
    const r = await vender(4, { useLoyaltyReward: true }).expect(400);
    expect(r.body.message).toMatch(/identifique o cliente/);
  });

  it("a devolucao tira os selos que a venda deu, e devolve o premio usado", async () => {
    await ligar().expect(200);
    const grande = await vender(20, { customerId: maria }).expect(201);
    const premiada = await vender(2, {
      customerId: maria,
      useLoyaltyReward: true,
      payments: [],
    }).expect(201);
    expect(await selos()).toBe(0);

    const devolver = (id: string) =>
      http()
        .post(`${api}/sales/orders/${id}/transitions`)
        .set("Authorization", dono)
        .send({ to: "returned", reason: "Cliente devolveu" });
    await devolver(premiada.body.saleId).expect(201);
    expect(await selos()).toBe(10);
    await devolver(grande.body.saleId).expect(201);
    expect(await selos()).toBe(0);
  });

  it("a venda pelo pedido (orcamento, confirmar, concluir) tambem da selo", async () => {
    await ligar().expect(200);
    const { body: produtos } = await http()
      .get(`${api}/registry/products`)
      .set("Authorization", dono)
      .expect(200);
    const pedido = await http()
      .post(`${api}/sales/orders`)
      .set("Authorization", dono)
      .send({
        branchId,
        customerId: maria,
        warehouseId: deposito,
        items: [{ productId: produtos.items[0].id, quantity: "5" }],
      })
      .expect(201);
    for (const to of ["confirmed", "fulfilled"]) {
      await http()
        .post(`${api}/sales/orders/${pedido.body.id}/transitions`)
        .set("Authorization", dono)
        .send({ to })
        .expect(201);
    }
    expect(await selos()).toBe(2);
  });

  it("so quem configura muda a regra; quem vende ve o cartao", async () => {
    const op = await seedUser(h.db, { role: "operator", companyId });
    const entrada = await http()
      .post(`${api}/auth/login`)
      .send({ email: op.email, password: op.password })
      .expect(200);
    const operador = `Bearer ${entrada.body.accessToken}`;
    await http()
      .put(`${api}/sales/loyalty/program`)
      .set("Authorization", operador)
      .send({ isActive: true, stepAmount: "1", stampsForReward: 1, rewardAmount: "1000" })
      .expect(403);
    await http()
      .get(`${api}/sales/loyalty/cards/${maria}`)
      .set("Authorization", operador)
      .expect(200);
    // Meio selo e "dez" nao passam.
    await ligar({ stampsForReward: 10.5 }).expect(400);
    await ligar({ stampsForReward: "dez" }).expect(400);
    await ligar({ stepAmount: "0" }).expect(400);
  });
});
