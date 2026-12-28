import { branches, companyModules } from "@nexora/core";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * O CRITERIO DE SAIDA da Fase 10.
 *
 * "Frente de caixa, sessao de caixa com abertura e fechamento, venda rapida com
 * multiplas formas de pagamento, sangria e suprimento, conferencia do turno."
 *
 * E o unico teste que prova que os CINCO modulos conversam: o PDV nao importa
 * Cadastros, Estoque, Vendas nem Financeiro - fala com os quatro por PORTAS, e
 * quem as liga e a aplicacao. Um fio solto ali nao aparece em nenhum teste de
 * modulo, porque cada um deles roda com dublês.
 *
 * O que mais importa aqui e a CADEIA: a venda de balcao nasce em Vendas, baixa
 * o estoque em Estoque, emite titulo no Financeiro e volta baixada - sem que o
 * PDV conheca nenhum dos quatro.
 */
describe("pdv, de ponta a ponta", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let branchId: string;
  let cliente: string;
  let produto: string;
  let deposito: string;
  let terminal: string;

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

    for (const moduleId of ["registry", "inventory", "sales", "pos", "finance"]) {
      await h.db.insert(companyModules).values({
        companyId,
        moduleId,
        isActive: true,
        activatedAt: new Date(),
      });
    }

    await prepararBalcao();
  });

  async function prepararBalcao(): Promise<void> {
    const parceiro = await request(h.app.getHttpServer())
      .post(`${api}/registry/partners`)
      .set("Authorization", auth)
      .send({
        roles: ["customer"],
        personType: "individual",
        legalName: "Consumidor",
      })
      .expect(201);
    cliente = parceiro.body.id;

    const unidade = await request(h.app.getHttpServer())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UNT", name: "Unidade", decimals: 0 })
      .expect(201);

    const p = await request(h.app.getHttpServer())
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({
        sku: "AGUA-500",
        barcode: "7891000100103",
        name: "Água 500ml",
        unitId: unidade.body.id,
        costPrice: "1.20",
        salePrice: "3.50",
      })
      .expect(201);
    produto = p.body.id;

    const cd = await request(h.app.getHttpServer())
      .post(`${api}/inventory/warehouses`)
      .set("Authorization", auth)
      .send({ branchId, code: "LOJA", name: "Loja", isDefault: true })
      .expect(201);
    deposito = cd.body.id;

    // Estoque para vender: sem entrada, a baixa da venda de balcao seria
    // recusada e o cupom morreria com o cliente na frente.
    await request(h.app.getHttpServer())
      .post(`${api}/inventory/moves`)
      .set("Authorization", auth)
      .send({
        warehouseId: deposito,
        productId: produto,
        kind: "in",
        quantity: "100",
        unitCost: "1.20",
      })
      .expect(201);

    const t = await request(h.app.getHttpServer())
      .post(`${api}/pos/terminals`)
      .set("Authorization", auth)
      .send({ branchId, code: "CX1", name: "Caixa 1", warehouseId: deposito })
      .expect(201);
    terminal = t.body.id;

    await request(h.app.getHttpServer())
      .put(`${api}/pos/settings`)
      .set("Authorization", auth)
      .send({ defaultCustomerId: cliente })
      .expect(200);

    // As contas padrao do Financeiro: sem elas a venda acontece e NAO gera
    // titulo - e e assim que deve ser numa instalacao recem-feita. Aqui elas
    // existem porque o que este teste prova e a CADEIA inteira, e a baixa
    // automatica do balcao e o ultimo elo dela.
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

  async function abrir(openingAmount = "100.00") {
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions`)
      .set("Authorization", auth)
      .send({ terminalId: terminal, openingAmount })
      .expect(201);
    return body;
  }

  async function saldo() {
    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/inventory/balances`)
      .set("Authorization", auth)
      .query({ productId: produto })
      .expect(200);
    return body.items?.[0] ?? null;
  }

  it("o turno inteiro: abre, vende em duas formas, sangra e fecha conferindo", async () => {
    const sessao = await abrir("100.00");
    expect(sessao.status).toBe("open");
    expect(sessao.conferencia.esperado).toBe("100.000000");
    // Aberto ainda nao tem diferenca: `null` significa "nao conferido", e zero
    // significaria "bateu".
    expect(sessao.conferencia.diferenca).toBeNull();

    // A venda pelo CODIGO DE BARRAS, como o leitor entrega. Duas garrafas a
    // 3,50 = 7,00, pagas 4,00 no cartao e 5,00 em dinheiro: troco de 2,00.
    const cupom = await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/sales`)
      .set("Authorization", auth)
      .send({
        items: [{ codigo: "7891000100103", quantity: "2" }],
        payments: [
          { method: "credit", amount: "4.00", authorization: "AUT-99" },
          { method: "cash", amount: "5.00" },
        ],
      })
      .expect(201);

    expect(cupom.body.total).toBe("7.000000");
    expect(cupom.body.troco).toBe("2.000000");
    expect(cupom.body.numero).toMatch(/^PED/);

    // A VENDA existe no modulo de Vendas, ja concluida - e nao um documento
    // proprio do PDV. Ter documento proprio criaria dois lugares para responder
    // "quanto vendi hoje".
    const venda = await request(h.app.getHttpServer())
      .get(`${api}/sales/orders/${cupom.body.saleId}`)
      .set("Authorization", auth)
      .expect(200);
    expect(venda.body.status).toBe("fulfilled");
    expect(venda.body.customerId).toBe(cliente);

    // O ESTOQUE saiu: 100 - 2.
    expect((await saldo()).quantity).toBe("98.000000");

    // O TITULO foi emitido pela venda e BAIXADO pelo balcao: quem paga no ato
    // nao deve nada, e um titulo em aberto para uma venda paga encheria o
    // contas a receber de lixo que ninguem consegue conciliar.
    const titulos = await request(h.app.getHttpServer())
      .get(`${api}/finance/documents`)
      .set("Authorization", auth)
      .query({ kind: "receivable" })
      .expect(200);
    expect(titulos.body.items).toHaveLength(1);
    expect(titulos.body.items[0].openAmount).toBe("0.000000");

    await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/movements`)
      .set("Authorization", auth)
      .send({ kind: "withdrawal", amount: "50.00", reason: "Envio ao cofre" })
      .expect(201);

    // Esperado: 100 (abertura) + 5 (dinheiro) - 2 (troco) - 50 (sangria) = 53.
    // O cartao NAO entra: esse dinheiro entra pelo banco, e nao pela gaveta.
    const antes = await request(h.app.getHttpServer())
      .get(`${api}/pos/sessions/${sessao.id}`)
      .set("Authorization", auth)
      .expect(200);
    expect(antes.body.conferencia.vendasEletronicas).toBe("4.000000");
    expect(antes.body.conferencia.esperado).toBe("53.000000");

    const fechada = await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/close`)
      .set("Authorization", auth)
      .send({ countedAmount: "52.00", differenceReason: "Falta de 1,00" })
      .expect(201);

    expect(fechada.body.status).toBe("closed");
    expect(fechada.body.conferencia.diferenca).toBe("-1.000000");
  });

  it("o terminal só tem um caixa aberto, e o segundo é recusado com uma frase", async () => {
    await abrir();
    const recusa = await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions`)
      .set("Authorization", auth)
      .send({ terminalId: terminal, openingAmount: "10" })
      .expect(409);
    expect(recusa.body.message).toMatch(/já tem um caixa aberto/i);
  });

  it("o código que não existe recusa a venda, e o estoque não se mexe", async () => {
    const sessao = await abrir();
    const recusa = await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/sales`)
      .set("Authorization", auth)
      .send({
        items: [{ codigo: "0000000000000", quantity: "1" }],
        payments: [{ method: "cash", amount: "10.00" }],
      })
      .expect(404);
    expect(recusa.body.message).toMatch(/Nenhum produto com o código/);
    expect((await saldo()).quantity).toBe("100.000000");
  });

  it("o pagamento que não cobre a venda é recusado ANTES de a venda existir", async () => {
    const sessao = await abrir();
    const recusa = await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/sales`)
      .set("Authorization", auth)
      .send({
        items: [{ codigo: "AGUA-500", quantity: "2" }],
        payments: [{ method: "cash", amount: "5.00" }],
      })
      .expect(400);
    expect(recusa.body.message).toMatch(/faltam 2\.000000/);
    // Antes a venda nascia e ficava sem pagamento. Agora o total vem de uma
    // simulacao em Vendas, conferida antes: nada gravado, estoque intacto.
    expect(recusa.body.message).toMatch(/Nada foi registrado/);
    expect((await saldo()).quantity).toBe("100.000000");
  });

  it("recebimento de estoque insuficiente derruba a venda ANTES de a gaveta receber", async () => {
    const sessao = await abrir();
    const recusa = await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/sales`)
      .set("Authorization", auth)
      .send({
        items: [{ codigo: "AGUA-500", quantity: "500" }],
        payments: [{ method: "cash", amount: "2000.00" }],
      });
    expect(recusa.status).toBeGreaterThanOrEqual(400);

    const detalhe = await request(h.app.getHttpServer())
      .get(`${api}/pos/sessions/${sessao.id}`)
      .set("Authorization", auth)
      .expect(200);
    expect(detalhe.body.pagamentos).toHaveLength(0);
    expect(detalhe.body.conferencia.esperado).toBe("100.000000");
  });

  it("o caixa fechado não vende mais, nem recebe movimento", async () => {
    const sessao = await abrir();
    await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/close`)
      .set("Authorization", auth)
      .send({ countedAmount: "100.00" })
      .expect(201);

    await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/sales`)
      .set("Authorization", auth)
      .send({
        items: [{ codigo: "AGUA-500", quantity: "1" }],
        payments: [{ method: "cash", amount: "10.00" }],
      })
      .expect(400);

    await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/movements`)
      .set("Authorization", auth)
      .send({ kind: "supply", amount: "10.00", reason: "reforço" })
      .expect(400);
  });

  it("o balcão NÃO é a porta dos fundos do desconto", async () => {
    // Quem opera o caixa tem `pos.sale.register` por padrao, e limite de
    // desconto zero enquanto o administrador nao der outro. Sem a conferencia
    // na venda de balcao, o operador concederia pelo caixa o desconto que a
    // rota de Vendas recusa - um limite contornado por outro modulo.
    const operador = await seedUser(h.db, { role: "operator", companyId });
    const entrada = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: operador.email, password: operador.password })
      .expect(200);
    const comoOperador = `Bearer ${entrada.body.accessToken}`;

    const sessao = await abrir();

    // Vender, ele pode.
    await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/sales`)
      .set("Authorization", comoOperador)
      .send({
        items: [{ codigo: "AGUA-500", quantity: "1" }],
        payments: [{ method: "cash", amount: "3.50" }],
      })
      .expect(201);

    // Descontar, nao.
    const recusa = await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/sales`)
      .set("Authorization", comoOperador)
      .send({
        discount: "1.00",
        items: [{ codigo: "AGUA-500", quantity: "1" }],
        payments: [{ method: "cash", amount: "2.50" }],
      })
      .expect(403);
    expect(recusa.body.message).toMatch(/desconto/i);

    // E o dono, sim: o que muda e a permissao, e nao a rota.
    await request(h.app.getHttpServer())
      .post(`${api}/pos/sessions/${sessao.id}/sales`)
      .set("Authorization", auth)
      .send({
        discount: "1.00",
        items: [{ codigo: "AGUA-500", quantity: "1" }],
        payments: [{ method: "cash", amount: "2.50" }],
      })
      .expect(201);
  });

  describe("o desconto de pagamento (no Pix ou no dinheiro)", () => {
    async function comoOperador(): Promise<string> {
      const operador = await seedUser(h.db, { role: "operator", companyId });
      const entrada = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: operador.email, password: operador.password })
        .expect(200);
      return `Bearer ${entrada.body.accessToken}`;
    }

    const regra = (percentual: string, formas: string[]) =>
      request(h.app.getHttpServer())
        .put(`${api}/sales/discount-policy/payment`)
        .set("Authorization", auth)
        .send({ paymentDiscountPercent: percentual, paymentDiscountMethods: formas });

    const vender = (quem: string, sessao: string, corpo: Record<string, unknown>) =>
      request(h.app.getHttpServer())
        .post(`${api}/pos/sessions/${sessao}/sales`)
        .set("Authorization", quem)
        .send({ items: [{ codigo: "AGUA-500", quantity: "2" }], ...corpo });

    async function vendasFeitas(): Promise<number> {
      const { body } = await request(h.app.getHttpServer())
        .get(`${api}/sales/orders`)
        .set("Authorization", auth)
        .expect(200);
      return body.total;
    }

    it("vale para quem tem limite zero, e fica gravado separado no pedido", async () => {
      await regra("10", ["cash", "pix"]).expect(200);
      const operador = await comoOperador();
      const sessao = await abrir();

      // O operador ve a regra, para a tela oferecer.
      const meu = await request(h.app.getHttpServer())
        .get(`${api}/sales/discount-policy/me`)
        .set("Authorization", operador)
        .expect(200);
      expect(Number(meu.body.paymentDiscountPercent)).toBe(10);
      expect(meu.body.paymentDiscountMethods).toEqual(["cash", "pix"]);

      // 2 x 3,50 = 7,00; no Pix, 6,30 exatos.
      const cupom = await vender(operador, sessao.id, {
        paymentDiscount: true,
        payments: [{ method: "pix", amount: "6.30" }],
      }).expect(201);
      expect(cupom.body.total).toBe("6.300000");
      expect(cupom.body.descontoDePagamento).toBe("0.700000");

      const venda = await request(h.app.getHttpServer())
        .get(`${api}/sales/orders/${cupom.body.saleId}`)
        .set("Authorization", auth)
        .expect(200);
      expect(venda.body.paymentDiscount).toBe("0.700000");
      expect(venda.body.items[0].discount).toBe("0.700000");

      // Mas nada por cima: o limite dele e zero.
      await vender(operador, sessao.id, {
        paymentDiscount: true,
        discount: "0.10",
        payments: [{ method: "pix", amount: "6.20" }],
      }).expect(403);
    });

    it("no cartao, misturado com cartao, ou sem a regra configurada, e recusado sem gravar", async () => {
      const sessao = await abrir();
      const semRegra = await vender(auth, sessao.id, {
        paymentDiscount: true,
        payments: [{ method: "cash", amount: "6.30" }],
      }).expect(400);
      expect(semRegra.body.message).toMatch(/não tem desconto de pagamento/);

      await regra("10", ["cash", "pix"]).expect(200);
      const cartao = await vender(auth, sessao.id, {
        paymentDiscount: true,
        payments: [{ method: "credit", amount: "6.30" }],
      }).expect(400);
      expect(cartao.body.message).toMatch(/dinheiro ou Pix/);
      await vender(auth, sessao.id, {
        paymentDiscount: true,
        payments: [
          { method: "pix", amount: "3.00" },
          { method: "debit", amount: "3.30" },
        ],
      }).expect(400);
      expect(await vendasFeitas()).toBe(0);
    });

    it("o teto do produto limita o desconto, e o Pix pago pela previa errada nao grava nada", async () => {
      await regra("10", ["pix"]).expect(200);
      await request(h.app.getHttpServer())
        .patch(`${api}/registry/products/${produto}`)
        .set("Authorization", auth)
        .send({ maxDiscountPercent: "5" })
        .expect(200);
      const sessao = await abrir();

      // A tela, sem saber do teto, mostraria 6,30. O total real e 6,65.
      const errado = await vender(auth, sessao.id, {
        paymentDiscount: true,
        payments: [{ method: "pix", amount: "6.30" }],
      }).expect(400);
      expect(errado.body.message).toMatch(/total é 6\.650000.*Nada foi registrado/);
      expect(await vendasFeitas()).toBe(0);

      const certo = await vender(auth, sessao.id, {
        paymentDiscount: true,
        payments: [{ method: "pix", amount: "6.65" }],
      }).expect(201);
      expect(certo.body.descontoDePagamento).toBe("0.350000");
    });

    it("so quem configura descontos muda a regra, e percentual sem forma e recusado", async () => {
      const operador = await comoOperador();
      await request(h.app.getHttpServer())
        .put(`${api}/sales/discount-policy/payment`)
        .set("Authorization", operador)
        .send({ paymentDiscountPercent: "50", paymentDiscountMethods: ["cash"] })
        .expect(403);
      await regra("10", []).expect(400);
      await regra("0", []).expect(200);
      await regra("10", ["boleto"]).expect(400);
    });
  });

  it("sem o módulo ativo, o PDV responde 403 - e o menu não o oferece", async () => {
    await h.db
      .update(companyModules)
      .set({ isActive: false })
      .where(moduloDaEmpresa(companyId, "pos"));

    const recusa = await request(h.app.getHttpServer())
      .get(`${api}/pos/terminals`)
      .set("Authorization", auth)
      .expect(403);
    expect(recusa.body.code).toBe("MODULE_NOT_ACTIVE");

    // O menu usa AS MESMAS concessoes que os guards: ele nao protege nada, mas
    // nao pode discordar do backend.
    const nav = await request(h.app.getHttpServer())
      .get(`${api}/modules/navigation`)
      .set("Authorization", auth)
      .expect(200);
    expect(JSON.stringify(nav.body)).not.toContain("/pdv");
  });
});

function moduloDaEmpresa(companyId: string, moduleId: string) {
  return and(eq(companyModules.companyId, companyId), eq(companyModules.moduleId, moduleId))!;
}
