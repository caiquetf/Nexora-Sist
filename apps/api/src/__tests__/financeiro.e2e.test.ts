import { branches, companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * O ciclo completo do briefing 37, agora com o dinheiro.
 *
 * "login -> cadastrar cliente -> cadastrar produto -> criar venda -> baixar
 * estoque -> registrar pagamento."
 *
 * A Fase 7 parou na baixa de estoque. Aqui ele fecha: a venda concluida emite
 * o titulo a receber, e a baixa do titulo registra o pagamento - com o razao
 * fechando em zero do inicio ao fim.
 *
 * E o unico teste que prova que os QUATRO modulos conversam sem se importar:
 * Vendas nao importa Financeiro, Financeiro nao importa Vendas, e quem liga as
 * pontas e a aplicacao.
 */
describe("financeiro, de ponta a ponta", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let branchId: string;
  let cliente: string;
  let contas: Record<string, string>;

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
      await h.db
        .insert(companyModules)
        .values({ companyId, moduleId, isActive: true, activatedAt: new Date() });
    }
    contas = await montarPlano();
    cliente = await criarCliente();
  });

  const http = () => request(h.app.getHttpServer());

  async function montarPlano(): Promise<Record<string, string>> {
    const criadas: Record<string, string> = {};
    for (const [chave, code, name, kind] of [
      ["caixa", "1.01", "Caixa", "asset"],
      ["clientes", "1.02", "Clientes", "asset"],
      ["fornecedores", "2.01", "Fornecedores", "liability"],
      ["receita", "3.01", "Receita de vendas", "revenue"],
      ["despesa", "4.01", "Despesa operacional", "expense"],
      ["descontos", "4.02", "Descontos concedidos", "expense"],
    ] as const) {
      const res = await http()
        .post(`${api}/finance/accounts`)
        .set("Authorization", auth)
        .send({ code, name, kind })
        .expect(201);
      criadas[chave] = res.body.id;
    }
    return criadas;
  }

  async function criarCliente(): Promise<string> {
    const res = await http()
      .post(`${api}/registry/partners`)
      .set("Authorization", auth)
      .send({
        roles: ["customer"],
        personType: "company",
        legalName: "Padaria Central LTDA",
        document: "11222333000181",
      })
      .expect(201);
    return res.body.id;
  }

  const balancete = async (recorte = "") => {
    const res = await http()
      .get(`${api}/finance/trial-balance${recorte}`)
      .set("Authorization", auth)
      .expect(200);
    return res.body;
  };

  it("emite titulo, baixa parcial e total, e o razao fecha o tempo todo", async () => {
    const titulo = await http()
      .post(`${api}/finance/documents`)
      .set("Authorization", auth)
      .send({
        branchId,
        kind: "receivable",
        partnerId: cliente,
        description: "Serviço prestado",
        issueDate: "2026-08-01",
        dueDate: "2026-09-01",
        amount: "1000.00",
        accountId: contas.clientes,
        counterAccountId: contas.receita,
      })
      .expect(201);

    expect(titulo.body.status).toBe("open");
    expect(titulo.body.openAmount).toBe("1000.000000");
    // O titulo nasceu com o lancamento dele: sem isto, o contas a receber e o
    // balancete seriam dois numeros sobre o mesmo dinheiro.
    expect(titulo.body.entryId).toBeTruthy();
    expect((await balancete()).diferenca).toBe("0.000000");

    const banco = await http()
      .post(`${api}/finance/bank-accounts`)
      .set("Authorization", auth)
      .send({ branchId, name: "Conta corrente", accountId: contas.caixa })
      .expect(201);

    // BAIXA PARCIAL.
    const parcial = await http()
      .post(`${api}/finance/documents/${titulo.body.id}/settlements`)
      .set("Authorization", auth)
      .send({ settlementDate: "2026-08-15", amount: "400.00", bankAccountId: banco.body.id })
      .expect(201);
    expect(parcial.body.status).toBe("partial");
    expect(parcial.body.openAmount).toBe("600.000000");
    expect((await balancete()).diferenca).toBe("0.000000");

    // BAIXA FINAL, com desconto: o cliente pagou 550 e ficou quite.
    const final = await http()
      .post(`${api}/finance/documents/${titulo.body.id}/settlements`)
      .set("Authorization", auth)
      .send({
        settlementDate: "2026-08-20",
        amount: "600.00",
        discount: "50.00",
        bankAccountId: banco.body.id,
        discountAccountId: contas.descontos,
      })
      .expect(201);
    expect(final.body.status).toBe("settled");
    expect(final.body.openAmount).toBe("0.000000");

    // O razao fecha, e o caixa recebeu 950 - e nao 1000: 400 + (600 - 50).
    const fechamento = await balancete();
    expect(fechamento.diferenca).toBe("0.000000");
    const caixa = fechamento.linhas.find((l: { code: string }) => l.code === "1.01");
    expect(caixa.saldo).toBe("950.000000");
    // Clientes zerou: 1000 debitados na emissao, 1000 creditados nas baixas.
    const clientes = fechamento.linhas.find((l: { code: string }) => l.code === "1.02");
    expect(clientes.saldo).toBe("0.000000");
    // E os 50 de desconto viraram despesa, e nao sumiram.
    const descontos = fechamento.linhas.find((l: { code: string }) => l.code === "4.02");
    expect(descontos.saldo).toBe("50.000000");
  });

  it("a baixa que passa do titulo e recusada", async () => {
    const titulo = await emitirSimples("100.00");
    await http()
      .post(`${api}/finance/documents/${titulo}/settlements`)
      .set("Authorization", auth)
      .send({ settlementDate: "2026-08-15", amount: "150.00", financialAccountId: contas.caixa })
      .expect(400);
  });

  it("o lancamento que nao fecha e recusado, com a diferenca na mensagem", async () => {
    const res = await http()
      .post(`${api}/finance/entries`)
      .set("Authorization", auth)
      .send({
        branchId,
        entryDate: "2026-08-01",
        lines: [
          { accountId: contas.caixa, side: "debit", amount: "100.00" },
          { accountId: contas.receita, side: "credit", amount: "99.99" },
        ],
      })
      .expect(400);
    expect(res.body.message).toMatch(/não fecha/i);
    expect(res.body.message).toMatch(/0\.010000/);
  });

  it("nao ha rota para alterar nem apagar um lancamento: corrigir e estornar", async () => {
    const lancamento = await http()
      .post(`${api}/finance/entries`)
      .set("Authorization", auth)
      .send({
        branchId,
        entryDate: "2026-08-01",
        memo: "Errado",
        lines: [
          { accountId: contas.caixa, side: "debit", amount: "100.00" },
          { accountId: contas.receita, side: "credit", amount: "100.00" },
        ],
      })
      .expect(201);

    await http()
      .put(`${api}/finance/entries/${lancamento.body.id}`)
      .set("Authorization", auth)
      .send({ memo: "Certo" })
      .expect(404);
    await http()
      .delete(`${api}/finance/entries/${lancamento.body.id}`)
      .set("Authorization", auth)
      .expect(404);

    const estorno = await http()
      .post(`${api}/finance/entries/${lancamento.body.id}/reversals`)
      .set("Authorization", auth)
      .send({ reason: "conta trocada" })
      .expect(201);
    expect(estorno.body.reversesId).toBe(lancamento.body.id);
    // Os dois ficam no razao, e a soma deles e zero.
    expect((await balancete()).diferenca).toBe("0.000000");
    const caixa = (await balancete()).linhas.find((l: { code: string }) => l.code === "1.01");
    expect(caixa.saldo).toBe("0.000000");
  });

  it("lancar numa conta SINTETICA e recusado: somaria em dobro no balancete", async () => {
    // Criar uma filha transforma a mae em sintetica.
    await http()
      .post(`${api}/finance/accounts`)
      .set("Authorization", auth)
      .send({ code: "4.01.001", name: "Energia", kind: "expense", parentId: contas.despesa })
      .expect(201);

    const res = await http()
      .post(`${api}/finance/entries`)
      .set("Authorization", auth)
      .send({
        branchId,
        entryDate: "2026-08-01",
        lines: [
          { accountId: contas.despesa, side: "debit", amount: "10.00" },
          { accountId: contas.caixa, side: "credit", amount: "10.00" },
        ],
      })
      .expect(400);
    expect(res.body.message).toMatch(/sintética/i);
  });

  describe("o ciclo do briefing 37, fechado: da venda ao pagamento", () => {
    /** Configura quais contas a emissao automatica usa. */
    async function configurarContasPadrao(): Promise<void> {
      await http()
        .post(`${api}/finance/preferences/accounts`)
        .set("Authorization", auth)
        .send({ clientes: contas.clientes, receitaDeVendas: contas.receita })
        .expect(200);
    }

    /** Produto com saldo, e um deposito de onde ele sai. */
    async function prepararMercadoria(): Promise<{ produto: string; deposito: string }> {
      const unidade = await http()
        .post(`${api}/registry/units`)
        .set("Authorization", auth)
        .send({ code: "UN", name: "Unidade", decimals: 0 })
        .expect(201);
      const item = await http()
        .post(`${api}/registry/products`)
        .set("Authorization", auth)
        .send({ sku: "ARR-5", name: "Arroz 5kg", unitId: unidade.body.id, salePrice: "30.00" })
        .expect(201);
      const cd = await http()
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", auth)
        .send({ branchId, code: "CD", name: "Central", isDefault: true })
        .expect(201);
      await http()
        .post(`${api}/inventory/moves`)
        .set("Authorization", auth)
        .send({
          warehouseId: cd.body.id,
          productId: item.body.id,
          kind: "in",
          quantity: "100",
          unitCost: "20.00",
        })
        .expect(201);
      return { produto: item.body.id, deposito: cd.body.id };
    }

    async function venderEConcluir(produto: string, deposito: string): Promise<string> {
      const venda = await http()
        .post(`${api}/sales/orders`)
        .set("Authorization", auth)
        .send({
          branchId,
          customerId: cliente,
          warehouseId: deposito,
          items: [{ productId: produto, quantity: "3" }],
        })
        .expect(201);
      await http()
        .post(`${api}/sales/orders/${venda.body.id}/transitions`)
        .set("Authorization", auth)
        .send({ to: "confirmed" })
        .expect(201);
      await http()
        .post(`${api}/sales/orders/${venda.body.id}/transitions`)
        .set("Authorization", auth)
        .send({ to: "fulfilled" })
        .expect(201);
      return venda.body.id;
    }

    it("a venda concluida emite o titulo, e a baixa dele registra o pagamento", async () => {
      await configurarContasPadrao();
      const { produto, deposito } = await prepararMercadoria();
      const vendaId = await venderEConcluir(produto, deposito);

      // O titulo nasceu da venda, pela PORTA - Vendas nao importa Financeiro.
      const titulos = await http()
        .get(`${api}/finance/documents?kind=receivable`)
        .set("Authorization", auth)
        .expect(200);
      expect(titulos.body.items).toHaveLength(1);
      const titulo = titulos.body.items[0];
      expect(titulo.amount).toBe("90.000000");
      expect(titulo.status).toBe("open");

      const ficha = await http()
        .get(`${api}/finance/documents/${titulo.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(ficha.body.origin).toBe("sale");
      expect(ficha.body.referenceId).toBe(vendaId);

      // REGISTRAR O PAGAMENTO: o ultimo passo do briefing 37.
      const pago = await http()
        .post(`${api}/finance/documents/${titulo.id}/settlements`)
        .set("Authorization", auth)
        .send({
          settlementDate: "2026-08-25",
          amount: "90.00",
          financialAccountId: contas.caixa,
        })
        .expect(201);
      expect(pago.body.status).toBe("settled");

      // E o razao fecha, com o caixa tendo recebido os 90.
      const fechamento = await balancete();
      expect(fechamento.diferenca).toBe("0.000000");
      const caixa = fechamento.linhas.find((l: { code: string }) => l.code === "1.01");
      expect(caixa.saldo).toBe("90.000000");
      const clientes = fechamento.linhas.find((l: { code: string }) => l.code === "1.02");
      expect(clientes.saldo).toBe("0.000000");
    });

    it("sem contas padrao configuradas, a venda acontece e NAO gera titulo", async () => {
      // Uma instalacao recem-feita nao tem plano de contas. Recusar a venda por
      // isso seria o modulo errado dando a palavra final - a mercadoria ja saiu.
      const { produto, deposito } = await prepararMercadoria();
      await venderEConcluir(produto, deposito);

      const titulos = await http()
        .get(`${api}/finance/documents`)
        .set("Authorization", auth)
        .expect(200);
      expect(titulos.body.items).toHaveLength(0);
    });

    it("nao emite DOIS titulos para a mesma venda", async () => {
      await configurarContasPadrao();
      const { produto, deposito } = await prepararMercadoria();
      const vendaId = await venderEConcluir(produto, deposito);

      // A retomada da baixa passa pela ponte de novo. Um segundo titulo
      // cobraria o cliente duas vezes.
      await http()
        .post(`${api}/sales/orders/${vendaId}/transitions`)
        .set("Authorization", auth)
        .send({ to: "fulfilled" })
        .expect(400);

      const titulos = await http()
        .get(`${api}/finance/documents`)
        .set("Authorization", auth)
        .expect(200);
      expect(titulos.body.items).toHaveLength(1);
    });
  });

  async function emitirSimples(valor: string): Promise<string> {
    const res = await http()
      .post(`${api}/finance/documents`)
      .set("Authorization", auth)
      .send({
        branchId,
        kind: "receivable",
        partnerId: cliente,
        issueDate: "2026-08-01",
        dueDate: "2026-09-01",
        amount: valor,
        accountId: contas.clientes,
        counterAccountId: contas.receita,
      })
      .expect(201);
    return res.body.id;
  }
});
