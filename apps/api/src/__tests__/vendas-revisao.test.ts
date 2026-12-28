import { branches, companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * As regressoes da revisao da Fase 7.
 *
 * Um teste por defeito encontrado, escrito para FALHAR no codigo anterior. O
 * valor deles nao e provar que a correcao funciona hoje - e impedir que ela
 * seja desfeita sem que ninguem perceba, que e como esses defeitos voltam.
 */
describe("regressoes da revisao de Vendas", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let branchId: string;
  let cliente: string;
  let deposito: string;
  let unidadePadrao: string;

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

    for (const moduleId of ["registry", "inventory", "sales"]) {
      await h.db
        .insert(companyModules)
        .values({ companyId, moduleId, isActive: true, activatedAt: new Date() });
    }
    await prepararBase();
  });

  const http = () => request(h.app.getHttpServer());

  /** Cliente, unidade e deposito. Os produtos cada teste cria os seus. */
  async function prepararBase(): Promise<void> {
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

    const cd = await http()
      .post(`${api}/inventory/warehouses`)
      .set("Authorization", auth)
      .send({ branchId, code: "CD", name: "Central", isDefault: true })
      .expect(201);
    deposito = cd.body.id;
    // UMA unidade para a base inteira: cria-la a cada produto colidiria na
    // unicidade da sigla por empresa.
    unidadePadrao = await unidade();
  }

  async function unidade(code = "UNT", decimals = 0): Promise<string> {
    const res = await http()
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code, name: code, decimals })
      .expect(201);
    return res.body.id;
  }

  /** Um produto com saldo. `saldo` em branco significa nenhum movimento. */
  async function produtoCom(
    sku: string,
    nome: string,
    opcoes: { saldo?: string; unitId?: string; salePrice?: string } = {},
  ): Promise<string> {
    const res = await http()
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({
        sku,
        name: nome,
        unitId: opcoes.unitId ?? unidadePadrao,
        salePrice: opcoes.salePrice ?? "10.00",
      })
      .expect(201);

    if (opcoes.saldo) {
      await http()
        .post(`${api}/inventory/moves`)
        .set("Authorization", auth)
        .send({
          warehouseId: deposito,
          productId: res.body.id,
          kind: "in",
          quantity: opcoes.saldo,
          unitCost: "5.00",
        })
        .expect(201);
    }
    return res.body.id;
  }

  const criarVenda = (corpo: Record<string, unknown>) =>
    http()
      .post(`${api}/sales/orders`)
      .set("Authorization", auth)
      .send({ branchId, customerId: cliente, warehouseId: deposito, ...corpo });

  const mover = (id: string, to: string, reason?: string) =>
    http()
      .post(`${api}/sales/orders/${id}/transitions`)
      .set("Authorization", auth)
      .send({ to, ...(reason ? { reason } : {}) });

  const saldoDe = async (productId: string): Promise<string> => {
    const res = await http()
      .get(`${api}/inventory/balances?productId=${productId}`)
      .set("Authorization", auth)
      .expect(200);
    return res.body.items[0]?.quantity ?? "0";
  };

  describe("a baixa de estoque e uma transacao so", () => {
    it("uma linha recusada por saldo nao deixa as anteriores baixadas", async () => {
      // Duas linhas: a primeira cabe no saldo, a segunda nao. Item a item, a
      // primeira ficava gravada e commitada, e a mercadoria dela sumia do
      // sistema. Em lote, ou entram as duas ou nenhuma.
      const farto = await produtoCom("FARTO", "Produto com saldo", { saldo: "100" });
      const escasso = await produtoCom("ESCASSO", "Produto quase sem saldo", { saldo: "1" });

      const venda = await criarVenda({
        items: [
          { productId: farto, quantity: "5" },
          { productId: escasso, quantity: "50" },
        ],
      }).expect(201);
      await mover(venda.body.id, "confirmed").expect(201);

      const recusa = await mover(venda.body.id, "fulfilled");
      expect(recusa.status).toBeGreaterThanOrEqual(400);

      // NENHUMA das duas saiu. Este era o defeito: 95 aqui.
      expect(await saldoDe(farto)).toBe("100.000000");
      expect(await saldoDe(escasso)).toBe("1.000000");
    });
  });

  describe("venda concluida sem baixa", () => {
    it("pode ser retomada, e a retomada baixa o estoque", async () => {
      const farto = await produtoCom("RET-A", "Com saldo", { saldo: "100" });
      const escasso = await produtoCom("RET-B", "Sem saldo", { saldo: "1" });

      const venda = await criarVenda({
        items: [
          { productId: farto, quantity: "2" },
          { productId: escasso, quantity: "40" },
        ],
      }).expect(201);
      await mover(venda.body.id, "confirmed").expect(201);
      // Saldo insuficiente e CONFLITO (409), e nao pedido malformado.
      await mover(venda.body.id, "fulfilled").expect(409);

      // O documento ficou concluido sem movimento nenhum, e DIZ isso.
      const ficha = await http()
        .get(`${api}/sales/orders/${venda.body.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(ficha.body.status).toBe("fulfilled");
      expect(ficha.body.baixaPendente).toBe(true);
      expect(ficha.body.proximos).toContain("fulfilled");

      // Reposto o saldo que faltava, a retomada conclui o que ficou pela metade.
      await http()
        .post(`${api}/inventory/moves`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: escasso, kind: "in", quantity: "100" })
        .expect(201);

      const retomada = await mover(venda.body.id, "fulfilled").expect(201);
      expect(retomada.body.baixaPendente).toBe(false);
      expect(await saldoDe(farto)).toBe("98.000000");
      expect(await saldoDe(escasso)).toBe("61.000000");
    });

    it("a devolucao nao credita mercadoria que nunca saiu", async () => {
      const farto = await produtoCom("DEV-A", "Com saldo", { saldo: "100" });
      const escasso = await produtoCom("DEV-B", "Sem saldo", { saldo: "1" });

      const venda = await criarVenda({
        items: [
          { productId: farto, quantity: "2" },
          { productId: escasso, quantity: "40" },
        ],
      }).expect(201);
      await mover(venda.body.id, "confirmed").expect(201);
      // Saldo insuficiente e CONFLITO (409), e nao pedido malformado.
      await mover(venda.body.id, "fulfilled").expect(409);

      // Devolver uma venda cuja baixa nunca aconteceu mandava TODAS as linhas
      // de volta ao estoque: 102 e 41, mercadoria criada do nada.
      await mover(venda.body.id, "returned", "cliente desistiu").expect(201);
      expect(await saldoDe(farto)).toBe("100.000000");
      expect(await saldoDe(escasso)).toBe("1.000000");
    });
  });

  describe("desconto ja concedido", () => {
    it("nao pode ser apagado por quem nao pode conceder desconto", async () => {
      const produto = await produtoCom("DESC", "Produto", { saldo: "100" });
      const venda = await criarVenda({
        items: [{ productId: produto, quantity: "10" }],
        discount: "15.00",
      }).expect(201);
      expect(venda.body.discount).toBe("15.000000");

      // Um operador: cria pedido, mas nao concede desconto.
      const operador = await seedUser(h.db, { role: "operator", companyId });
      const entrada = await http()
        .post(`${api}/auth/login`)
        .send({ email: operador.email, password: operador.password })
        .expect(200);
      const authOperador = `Bearer ${entrada.body.accessToken}`;

      // O PUT sem desconto nenhum passava livre e zerava os 15 - aumentando o
      // total do documento sem que ninguem tivesse pedido.
      await http()
        .put(`${api}/sales/orders/${venda.body.id}`)
        .set("Authorization", authOperador)
        .send({
          branchId,
          customerId: cliente,
          warehouseId: deposito,
          items: [{ productId: produto, quantity: "10" }],
        })
        .expect(403);

      const depois = await http()
        .get(`${api}/sales/orders/${venda.body.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(depois.body.discount).toBe("15.000000");
    });
  });

  describe("edicao do orcamento", () => {
    it("grava a filial trocada, em vez de descarta-la em silencio", async () => {
      const [outra] = await h.db
        .insert(branches)
        .values({ companyId, code: "002", name: "Filial Sul" })
        .returning();
      const produto = await produtoCom("FIL", "Produto", { saldo: "10" });
      const venda = await criarVenda({ items: [{ productId: produto, quantity: "1" }] }).expect(
        201,
      );

      await http()
        .put(`${api}/sales/orders/${venda.body.id}`)
        .set("Authorization", auth)
        .send({
          branchId: outra!.id,
          customerId: cliente,
          warehouseId: deposito,
          items: [{ productId: produto, quantity: "1" }],
        })
        .expect(200);

      const depois = await http()
        .get(`${api}/sales/orders/${venda.body.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(depois.body.branchId).toBe(outra!.id);
    });

    it("recusa um parceiro que e so fornecedor, como a criacao ja recusava", async () => {
      const fornecedor = await http()
        .post(`${api}/registry/partners`)
        .set("Authorization", auth)
        .send({
          roles: ["supplier"],
          personType: "company",
          legalName: "Atacado Distribuidor LTDA",
          document: "11444777000161",
        })
        .expect(201);

      const produto = await produtoCom("FORN", "Produto", { saldo: "10" });
      const venda = await criarVenda({ items: [{ productId: produto, quantity: "1" }] }).expect(
        201,
      );

      await http()
        .put(`${api}/sales/orders/${venda.body.id}`)
        .set("Authorization", auth)
        .send({
          branchId,
          customerId: fornecedor.body.id,
          warehouseId: deposito,
          items: [{ productId: produto, quantity: "1" }],
        })
        .expect(404);
    });

    it("recusa a filial de OUTRA empresa, e nao a grava", async () => {
      const outraEmpresa = await seedUser(h.db, { role: "owner" });
      const [filialAlheia] = await h.db
        .insert(branches)
        .values({ companyId: outraEmpresa.companyId, code: "999", name: "Alheia" })
        .returning();

      const produto = await produtoCom("XEMP", "Produto", { saldo: "10" });
      // O `branchId` vem do corpo, e nada o conferia contra a empresa da sessao.
      await criarVenda({
        branchId: filialAlheia!.id,
        items: [{ productId: produto, quantity: "1" }],
      }).expect(404);
    });
  });

  describe("reservado", () => {
    it("conta so os pedidos confirmados, e soma sem ponto flutuante", async () => {
      const un = await unidade("KGT", 3);
      const produto = await produtoCom("RESV", "Produto fracionado", {
        saldo: "100",
        unitId: un,
      });

      // Tres quantidades que em ponto flutuante binario nao somam exato.
      for (const quantidade of ["0.1", "0.2", "0.3"]) {
        const venda = await criarVenda({
          items: [{ productId: produto, quantity: quantidade }],
        }).expect(201);
        await mover(venda.body.id, "confirmed").expect(201);
      }
      // Um orcamento que NAO reserva, e uma venda cancelada que tambem nao.
      await criarVenda({ items: [{ productId: produto, quantity: "50" }] }).expect(201);
      const cancelada = await criarVenda({
        items: [{ productId: produto, quantity: "40" }],
      }).expect(201);
      await mover(cancelada.body.id, "confirmed").expect(201);
      await mover(cancelada.body.id, "cancelled", "desistencia").expect(201);

      const res = await http()
        .get(`${api}/sales/products/${produto}/reserved`)
        .set("Authorization", auth)
        .expect(200);
      // Exatamente 0.6, e nao 0.6000000000000001.
      expect(res.body.reserved).toBe("0.600000");
    });
  });

  describe("busca de produto por codigo", () => {
    it("acha pelo codigo exato mesmo com muitos nomes comecando pelo termo", async () => {
      // O produto procurado, e sessenta cujo NOME comeca pelo mesmo termo. Com
      // busca por palavra limitada a 50, o procurado ficava de fora da janela.
      const alvo = await produtoCom("CX10", "Produto alvo");
      for (let i = 0; i < 60; i++) {
        await produtoCom(`RUIDO-${i}`, `CX10 caixa variacao ${i}`);
      }

      const res = await http()
        .get(`${api}/registry/products?code=CX10&pageSize=5`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].id).toBe(alvo);
    });

    it("acha pelo codigo de barras tambem", async () => {
      const res = await http()
        .post(`${api}/registry/products`)
        .set("Authorization", auth)
        .send({
          sku: "BAR-1",
          name: "Com codigo de barras",
          unitId: unidadePadrao,
          barcode: "7891000100103",
        })
        .expect(201);

      const achado = await http()
        .get(`${api}/registry/products?code=7891000100103`)
        .set("Authorization", auth)
        .expect(200);
      expect(achado.body.items).toHaveLength(1);
      expect(achado.body.items[0].id).toBe(res.body.id);
    });
  });
});
