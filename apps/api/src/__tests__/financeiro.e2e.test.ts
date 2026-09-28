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

  describe("fluxo de caixa e doctor", () => {
    it("o realizado sai das baixas, e o previsto dos titulos em aberto", async () => {
      const banco = await http()
        .post(`${api}/finance/bank-accounts`)
        .set("Authorization", auth)
        .send({ branchId, name: "Conta", accountId: contas.caixa })
        .expect(201);

      const aReceber = await emitirSimples("1000.00");
      await http()
        .post(`${api}/finance/documents/${aReceber}/settlements`)
        .set("Authorization", auth)
        .send({ settlementDate: "2026-08-15", amount: "400.00", bankAccountId: banco.body.id })
        .expect(201);

      // Um titulo A PAGAR, ainda em aberto: ele entra no previsto como saida.
      await http()
        .post(`${api}/finance/documents`)
        .set("Authorization", auth)
        .send({
          branchId,
          kind: "payable",
          partnerId: cliente,
          issueDate: "2026-08-01",
          dueDate: "2026-09-10",
          amount: "300.00",
          accountId: contas.fornecedores,
          counterAccountId: contas.despesa,
        })
        .expect(201);

      const fluxo = await http()
        .get(`${api}/finance/cash-flow?porMes=true`)
        .set("Authorization", auth)
        .expect(200);

      // Realizado: entraram 400 em agosto, e nada saiu.
      expect(fluxo.body.realizado).toHaveLength(1);
      expect(fluxo.body.realizado[0]).toMatchObject({
        periodo: "2026-08",
        entradas: "400.000000",
        saidas: "0.000000",
      });
      expect(fluxo.body.totalRealizado).toBe("400.000000");

      // Previsto: 600 a receber em setembro (o que sobrou do titulo), e 300 a
      // pagar. O saldo do mes e 300, e as duas pontas aparecem separadas -
      // "saldo do mes" sozinho esconderia o movimento.
      const setembro = fluxo.body.previsto.find(
        (l: { periodo: string }) => l.periodo === "2026-09",
      );
      expect(setembro).toMatchObject({
        entradas: "600.000000",
        saidas: "300.000000",
        saldo: "300.000000",
      });
    });

    it("o doctor nao acha nada numa instalacao saudavel, e diz o que conferiu", async () => {
      await emitirSimples("100.00");
      const res = await http().get(`${api}/finance/doctor`).set("Authorization", auth).expect(200);
      expect(res.body.achados).toEqual([]);
      // Relatorio vazio sem dizer o que olhou nao distingue "esta tudo certo"
      // de "nao olhei nada".
      expect(res.body.conferido.length).toBeGreaterThan(0);
    });

    it("o doctor acha a venda concluida que nao gerou titulo", async () => {
      // Sem contas padrao: a venda acontece e nao emite titulo, de propósito.
      const unidade = await http()
        .post(`${api}/registry/units`)
        .set("Authorization", auth)
        .send({ code: "UN", name: "Unidade", decimals: 0 })
        .expect(201);
      const item = await http()
        .post(`${api}/registry/products`)
        .set("Authorization", auth)
        .send({ sku: "P-1", name: "Produto", unitId: unidade.body.id, salePrice: "50.00" })
        .expect(201);
      const cd = await http()
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", auth)
        .send({ branchId, code: "CD", name: "Central", isDefault: true })
        .expect(201);
      await http()
        .post(`${api}/inventory/moves`)
        .set("Authorization", auth)
        .send({ warehouseId: cd.body.id, productId: item.body.id, kind: "in", quantity: "10" })
        .expect(201);

      const venda = await http()
        .post(`${api}/sales/orders`)
        .set("Authorization", auth)
        .send({
          branchId,
          customerId: cliente,
          warehouseId: cd.body.id,
          items: [{ productId: item.body.id, quantity: "2" }],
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

      const res = await http().get(`${api}/finance/doctor`).set("Authorization", auth).expect(200);
      const achado = res.body.achados.find((a: { tipo: string }) => a.tipo === "venda_sem_titulo");
      expect(achado).toBeDefined();
      expect(achado.id).toBe(venda.body.id);
      // O achado diz o que fazer, e nao so que ha um problema.
      expect(achado.conserto).toMatch(/contas padrão/i);
    });
  });

  describe("conciliacao bancaria", () => {
    let banco: string;

    async function abrirConta(): Promise<string> {
      const res = await http()
        .post(`${api}/finance/bank-accounts`)
        .set("Authorization", auth)
        .send({ branchId, name: "Conta corrente", accountId: contas.caixa })
        .expect(201);
      return res.body.id;
    }

    /** Um titulo baixado pelo banco, na data dada. */
    async function baixarPeloBanco(valor: string, data: string): Promise<void> {
      const titulo = await emitirSimples(valor);
      await http()
        .post(`${api}/finance/documents/${titulo}/settlements`)
        .set("Authorization", auth)
        .send({ settlementDate: data, amount: valor, bankAccountId: banco })
        .expect(201);
    }

    const ofx = (transacoes: readonly { id: string; data: string; valor: string }[]) =>
      transacoes
        .map(
          (t) =>
            `<STMTTRN><DTPOSTED>${t.data}<TRNAMT>${t.valor}<FITID>${t.id}<MEMO>MOV ${t.id}</STMTTRN>`,
        )
        .join("\n");

    const importar = (conteudo: string) =>
      http()
        .post(`${api}/finance/bank-accounts/${banco}/statement`)
        .set("Authorization", auth)
        .send({ formato: "ofx", conteudo });

    beforeEach(async () => {
      banco = await abrirConta();
    });

    it("casa a linha do banco com a baixa, quando ha UMA candidata", async () => {
      await baixarPeloBanco("500.00", "2026-08-15");
      const res = await importar(ofx([{ id: "T1", data: "20260815", valor: "500.00" }])).expect(
        201,
      );

      expect(res.body).toMatchObject({ lidas: 1, importadas: 1, casadasAutomaticamente: 1 });

      const relatorio = await http()
        .get(`${api}/finance/bank-accounts/${banco}/reconciliation`)
        .set("Authorization", auth)
        .expect(200);
      expect(relatorio.body.conciliadas).toBe(1);
      expect(relatorio.body.doBancoSemLancamento).toHaveLength(0);
      expect(relatorio.body.lancadoSemExtrato).toHaveLength(0);
    });

    /**
     * DUAS LINHAS DO EXTRATO DISPUTANDO UMA BAIXA.
     *
     * O casamento automatico garantia "uma baixa por linha", mas nao "uma linha
     * por baixa". Duas entradas de 500,00 na mesma janela, com UMA baixa de
     * 500,00 no sistema: as duas linhas recebiam a mesma baixa, o indice unico
     * recusava, e como isso rodava dentro da transacao da importacao, NENHUMA
     * linha entrava. Reimportar dava o mesmo erro - a conta ficava sem como
     * ser conciliada.
     */
    it("duas linhas para uma baixa: importa tudo e não casa nenhuma sozinha", async () => {
      await baixarPeloBanco("500.00", "2026-08-15");

      const res = await importar(
        ofx([
          { id: "D1", data: "20260815", valor: "500.00" },
          { id: "D2", data: "20260816", valor: "500.00" },
        ]),
      ).expect(201);

      // A importacao passa inteira...
      expect(res.body).toMatchObject({ lidas: 2, importadas: 2 });
      // ...e a disputa fica para alguem decidir, como duas baixas para uma
      // linha ja ficavam. Casar uma delas "por sorte" seria afirmar o que o
      // sistema nao sabe.
      expect(res.body.casadasAutomaticamente).toBe(0);
    });

    it("casa dentro da janela de dias: o banco compensa depois", async () => {
      await baixarPeloBanco("500.00", "2026-08-15");
      const res = await importar(ofx([{ id: "T1", data: "20260817", valor: "500.00" }])).expect(
        201,
      );
      expect(res.body.casadasAutomaticamente).toBe(1);
    });

    it("NAO casa quando ha duas candidatas iguais: deixa pendente com as opcoes", async () => {
      // Dois recebimentos de 500 no mesmo dia. Casar com a "mais provavel"
      // erraria em silencio, e o erro so apareceria meses depois.
      await baixarPeloBanco("500.00", "2026-08-15");
      await baixarPeloBanco("500.00", "2026-08-15");

      const res = await importar(ofx([{ id: "T1", data: "20260815", valor: "500.00" }])).expect(
        201,
      );
      expect(res.body.casadasAutomaticamente).toBe(0);

      const relatorio = await http()
        .get(`${api}/finance/bank-accounts/${banco}/reconciliation`)
        .set("Authorization", auth)
        .expect(200);
      const pendente = relatorio.body.doBancoSemLancamento[0];
      expect(pendente.candidatas).toHaveLength(2);

      // Alguem escolhe, e a pendencia some.
      await http()
        .post(`${api}/finance/reconciliation/matches`)
        .set("Authorization", auth)
        .send({
          statementLineId: pendente.id,
          settlementId: pendente.candidatas[0].settlementId,
        })
        .expect(200);

      const depois = await http()
        .get(`${api}/finance/bank-accounts/${banco}/reconciliation`)
        .set("Authorization", auth)
        .expect(200);
      expect(depois.body.doBancoSemLancamento).toHaveLength(0);
      // A OUTRA baixa continua aparecendo como lancada sem extrato - e esta
      // certo: o banco so mostrou uma das duas.
      expect(depois.body.lancadoSemExtrato).toHaveLength(1);
    });

    it("aponta nos DOIS sentidos: tarifa do banco, e baixa sem extrato", async () => {
      // Uma baixa que o banco nao mostra, e uma tarifa que ninguem lancou.
      await baixarPeloBanco("100.00", "2026-08-10");
      await importar(ofx([{ id: "TAR1", data: "20260812", valor: "-29.90" }])).expect(201);

      const relatorio = await http()
        .get(`${api}/finance/bank-accounts/${banco}/reconciliation`)
        .set("Authorization", auth)
        .expect(200);

      // A tarifa: o banco cobrou e ninguem lancou. E a pergunta que um simples
      // campo "conciliado" na baixa nao responderia.
      expect(relatorio.body.doBancoSemLancamento).toHaveLength(1);
      expect(relatorio.body.doBancoSemLancamento[0].amount).toBe("-29.900000");
      // E a baixa de 100 que o extrato nao traz.
      expect(relatorio.body.lancadoSemExtrato).toHaveLength(1);
      expect(relatorio.body.lancadoSemExtrato[0].amount).toBe("100.000000");
    });

    it("reimportar o MESMO arquivo nao duplica nada", async () => {
      const arquivo = ofx([
        { id: "T1", data: "20260815", valor: "500.00" },
        { id: "T2", data: "20260816", valor: "-30.00" },
      ]);
      const primeira = await importar(arquivo).expect(201);
      expect(primeira.body).toMatchObject({ importadas: 2, repetidas: 0 });

      const segunda = await importar(arquivo).expect(201);
      expect(segunda.body).toMatchObject({ importadas: 0, repetidas: 2 });

      const relatorio = await http()
        .get(`${api}/finance/bank-accounts/${banco}/reconciliation`)
        .set("Authorization", auth)
        .expect(200);
      expect(relatorio.body.doBancoSemLancamento).toHaveLength(2);
    });

    it("a transacao ilegivel vira erro com a linha, e o resto entra", async () => {
      const res = await importar(
        [
          "<STMTTRN><DTPOSTED>20260815<TRNAMT>100.00<FITID>BOM</STMTTRN>",
          "<STMTTRN><DTPOSTED>20261345<TRNAMT>50.00<FITID>DATARUIM</STMTTRN>",
          "<STMTTRN><DTPOSTED>20260817<TRNAMT>25.00</STMTTRN>",
        ].join("\n"),
      ).expect(201);

      expect(res.body.importadas).toBe(1);
      expect(res.body.erros).toHaveLength(2);
      expect(res.body.erros[0].motivo).toMatch(/data inválida/);
      expect(res.body.erros[1].motivo).toMatch(/FITID/);
    });

    it("importar CSV exige apontar as colunas", async () => {
      await http()
        .post(`${api}/finance/bank-accounts/${banco}/statement`)
        .set("Authorization", auth)
        .send({ formato: "csv", conteudo: "Data;Valor\n15/08/2026;100,00" })
        .expect(400);

      const res = await http()
        .post(`${api}/finance/bank-accounts/${banco}/statement`)
        .set("Authorization", auth)
        .send({
          formato: "csv",
          conteudo: "Data;Valor;Historico\n15/08/2026;1.234,56;TED RECEBIDA",
          mapeamento: { data: "Data", valor: "Valor", descricao: "Historico" },
        })
        .expect(201);
      expect(res.body.importadas).toBe(1);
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
