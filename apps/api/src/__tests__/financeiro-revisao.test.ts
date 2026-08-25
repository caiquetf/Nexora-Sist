import { branches, companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * As regressoes da revisao da Fase 8.
 *
 * Um caso por defeito, escrito para FALHAR no codigo anterior. O valor deles
 * nao e provar que a correcao funciona hoje - e impedir que ela seja desfeita
 * sem que ninguem perceba, que e como esses defeitos voltam.
 */
describe("regressoes da revisao do Financeiro", () => {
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

    contas = {};
    for (const [chave, code, name, kind] of [
      ["caixa", "1.01", "Caixa", "asset"],
      ["clientes", "1.02", "Clientes", "asset"],
      ["fornecedores", "2.01", "Fornecedores", "liability"],
      ["receita", "3.01", "Receita", "revenue"],
      ["despesa", "4.01", "Despesa", "expense"],
    ] as const) {
      const res = await http()
        .post(`${api}/finance/accounts`)
        .set("Authorization", auth)
        .send({ code, name, kind })
        .expect(201);
      contas[chave] = res.body.id;
    }

    const parceiro = await http()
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
  });

  const http = () => request(h.app.getHttpServer());

  const balancete = async () => {
    const res = await http().get(`${api}/finance/trial-balance`).set("Authorization", auth);
    return res.body;
  };

  const saldoDe = async (code: string): Promise<string> => {
    const b = await balancete();
    return b.linhas.find((l: { code: string }) => l.code === code)?.saldo ?? "0.000000";
  };

  async function emitir(valor = "1000.00", kind = "receivable"): Promise<string> {
    const res = await http()
      .post(`${api}/finance/documents`)
      .set("Authorization", auth)
      .send({
        branchId,
        kind,
        partnerId: cliente,
        issueDate: "2026-08-01",
        dueDate: "2026-09-01",
        amount: valor,
        accountId: kind === "receivable" ? contas.clientes : contas.fornecedores,
        counterAccountId: kind === "receivable" ? contas.receita : contas.despesa,
      })
      .expect(201);
    return res.body.id;
  }

  describe("o razão e os documentos não se separam", () => {
    it("o lançamento de EMISSÃO de um título não se estorna avulso", async () => {
      const titulo = await emitir();
      const ficha = await http()
        .get(`${api}/finance/documents/${titulo}`)
        .set("Authorization", auth)
        .expect(200);

      // Estornar aqui revertia o razão e deixava o título em pé: o contas a
      // receber e o balancete passavam a falar números diferentes do mesmo
      // dinheiro, e o doctor não via.
      const recusa = await http()
        .post(`${api}/finance/entries/${ficha.body.entryId}/reversals`)
        .set("Authorization", auth)
        .send({ reason: "engano" })
        .expect(400);
      expect(recusa.body.message).toMatch(/título/i);

      expect(await saldoDe("1.02")).toBe("1000.000000");
    });

    it("o lançamento de BAIXA também não", async () => {
      const titulo = await emitir();
      const baixado = await http()
        .post(`${api}/finance/documents/${titulo}/settlements`)
        .set("Authorization", auth)
        .send({
          settlementDate: "2026-08-15",
          amount: "1000.00",
          financialAccountId: contas.caixa,
        })
        .expect(201);

      await http()
        .post(`${api}/finance/entries/${baixado.body.baixas[0].entryId}/reversals`)
        .set("Authorization", auth)
        .send({ reason: "engano" })
        .expect(400);
    });

    it("o lançamento avulso continua podendo ser estornado", async () => {
      const lancamento = await http()
        .post(`${api}/finance/entries`)
        .set("Authorization", auth)
        .send({
          branchId,
          entryDate: "2026-08-01",
          lines: [
            { accountId: contas.caixa, side: "debit", amount: "10.00" },
            { accountId: contas.receita, side: "credit", amount: "10.00" },
          ],
        })
        .expect(201);

      await http()
        .post(`${api}/finance/entries/${lancamento.body.id}/reversals`)
        .set("Authorization", auth)
        .send({ reason: "conta trocada" })
        .expect(201);
    });
  });

  describe("cancelamento de título", () => {
    it("tira o título do balancete, e não só muda a situação", async () => {
      const titulo = await emitir();
      expect(await saldoDe("1.02")).toBe("1000.000000");

      await http()
        .post(`${api}/finance/documents/${titulo}/cancellation`)
        .set("Authorization", auth)
        .send({ reason: "cliente desistiu" })
        .expect(201);

      // O documento dizia que não existe mais, e o razão continuava afirmando
      // que alguém deve.
      expect(await saldoDe("1.02")).toBe("0.000000");
      expect(await saldoDe("3.01")).toBe("0.000000");
      expect((await balancete()).diferenca).toBe("0.000000");
    });
  });

  describe("valor zero", () => {
    it("é recusado com mensagem, e não com erro do banco", async () => {
      const res = await http()
        .post(`${api}/finance/documents`)
        .set("Authorization", auth)
        .send({
          branchId,
          kind: "receivable",
          partnerId: cliente,
          issueDate: "2026-08-01",
          dueDate: "2026-09-01",
          amount: "0",
          accountId: contas.clientes,
          counterAccountId: contas.receita,
        })
        .expect(400);
      expect(JSON.stringify(res.body)).toMatch(/maior que zero/i);
    });
  });

  describe("plano de contas hierárquico", () => {
    it("a filha não duplica o código da mãe no caminho", async () => {
      const filha = await http()
        .post(`${api}/finance/accounts`)
        .set("Authorization", auth)
        .send({ code: "4.01.001", name: "Energia", kind: "expense", parentId: contas.despesa })
        .expect(201);

      // "4.01.4.01.001." quebrava o recorte por subárvore no balancete.
      expect(filha.body.path).toBe("4.01.001.");
      expect(filha.body.nivel).toBe(1);
    });

    it("o recorte por subárvore alcança a filha", async () => {
      const filha = await http()
        .post(`${api}/finance/accounts`)
        .set("Authorization", auth)
        .send({ code: "4.01.001", name: "Energia", kind: "expense", parentId: contas.despesa })
        .expect(201);

      await http()
        .post(`${api}/finance/entries`)
        .set("Authorization", auth)
        .send({
          branchId,
          entryDate: "2026-08-01",
          lines: [
            { accountId: filha.body.id, side: "debit", amount: "70.00" },
            { accountId: contas.caixa, side: "credit", amount: "70.00" },
          ],
        })
        .expect(201);

      const recorte = await http()
        .get(`${api}/finance/trial-balance?caminho=4.01.`)
        .set("Authorization", auth)
        .expect(200);
      expect(recorte.body.linhas).toHaveLength(1);
      expect(recorte.body.linhas[0].code).toBe("4.01.001");
    });
  });

  describe("conciliação bancária", () => {
    let banco: string;

    beforeEach(async () => {
      const res = await http()
        .post(`${api}/finance/bank-accounts`)
        .set("Authorization", auth)
        .send({ branchId, name: "Conta", accountId: contas.caixa })
        .expect(201);
      banco = res.body.id;
    });

    async function receber(valor: string, data: string): Promise<void> {
      const titulo = await emitir(valor);
      await http()
        .post(`${api}/finance/documents/${titulo}/settlements`)
        .set("Authorization", auth)
        .send({ settlementDate: data, amount: valor, bankAccountId: banco })
        .expect(201);
    }

    const ofx = (id: string, data: string, valor: string) =>
      `<STMTTRN><DTPOSTED>${data}<TRNAMT>${valor}<FITID>${id}<MEMO>M</STMTTRN>`;

    it("uma SAÍDA do banco não concilia com um RECEBIMENTO do mesmo valor", async () => {
      await receber("500.00", "2026-08-15");

      // Uma tarifa de -500 casava com o recebimento de +500: a conciliação
      // dizia que estava tudo certo justamente onde havia DUAS pendências.
      const res = await http()
        .post(`${api}/finance/bank-accounts/${banco}/statement`)
        .set("Authorization", auth)
        .send({ formato: "ofx", conteudo: ofx("TAR", "20260815", "-500.00") })
        .expect(201);
      expect(res.body.casadasAutomaticamente).toBe(0);

      const relatorio = await http()
        .get(`${api}/finance/bank-accounts/${banco}/reconciliation`)
        .set("Authorization", auth)
        .expect(200);
      expect(relatorio.body.doBancoSemLancamento).toHaveLength(1);
      expect(relatorio.body.lancadoSemExtrato).toHaveLength(1);
      // E a saída nem sequer aparece como candidata do recebimento.
      expect(relatorio.body.doBancoSemLancamento[0].candidatas).toHaveLength(0);
    });

    it("a entrada do banco continua conciliando com o recebimento", async () => {
      await receber("500.00", "2026-08-15");
      const res = await http()
        .post(`${api}/finance/bank-accounts/${banco}/statement`)
        .set("Authorization", auth)
        .send({ formato: "ofx", conteudo: ofx("REC", "20260815", "500.00") })
        .expect(201);
      expect(res.body.casadasAutomaticamente).toBe(1);
    });

    it("o casamento MANUAL recusa valores que não batem", async () => {
      await receber("500.00", "2026-08-15");
      await receber("700.00", "2026-08-15");
      await http()
        .post(`${api}/finance/bank-accounts/${banco}/statement`)
        .set("Authorization", auth)
        .send({ formato: "ofx", conteudo: ofx("X1", "20260815", "500.00") })
        .expect(201);

      const relatorio = await http()
        .get(`${api}/finance/bank-accounts/${banco}/reconciliation`)
        .set("Authorization", auth)
        .expect(200);
      // Uma pendência sobrou: a de 700, que o extrato não traz.
      const outraBaixa = relatorio.body.lancadoSemExtrato.find(
        (b: { amount: string }) => b.amount === "700.000000",
      );
      expect(outraBaixa).toBeDefined();

      // A linha de 500 já casou sozinha. Importo outra e tento casar com a
      // baixa errada: sem conferência, qualquer coisa casava com qualquer coisa.
      await http()
        .post(`${api}/finance/bank-accounts/${banco}/statement`)
        .set("Authorization", auth)
        .send({ formato: "ofx", conteudo: ofx("X2", "20260820", "123.45") })
        .expect(201);
      const depois = await http()
        .get(`${api}/finance/bank-accounts/${banco}/reconciliation`)
        .set("Authorization", auth)
        .expect(200);
      const pendente = depois.body.doBancoSemLancamento.find(
        (l: { externalId: string }) => l.externalId === "X2",
      );

      const recusa = await http()
        .post(`${api}/finance/reconciliation/matches`)
        .set("Authorization", auth)
        .send({ statementLineId: pendente.id, settlementId: outraBaixa.settlementId })
        .expect(400);
      expect(recusa.body.message).toMatch(/não batem/i);
    });
  });
});
