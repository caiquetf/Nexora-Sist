import { branches, companyModules } from "@nexora/core";
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Estoque, pela borda HTTP.
 *
 * Este arquivo prova o que nenhum teste do modulo sozinho prova: que a PONTE
 * entre Estoque e Cadastros esta ligada. O modulo declara a porta e roda com um
 * dublê; so aqui a implementacao de verdade entra em cena, e um fio solto
 * aparece - de preferencia como falha de partida, e nao como 500 no balcao.
 */
describe("estoque", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let deposito: string;
  let produto: string;
  let branchId: string;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    const user = await seedUser(h.db, { role: "owner" });
    companyId = user.companyId;
    // `seedUser` cria a empresa, e nao a filial: deposito e POR filial, entao
    // ela precisa existir antes.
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

    for (const moduleId of ["registry", "inventory"]) {
      await h.db.insert(companyModules).values({
        companyId,
        moduleId,
        isActive: true,
        activatedAt: new Date(),
      });
    }

    const unidade = await request(h.app.getHttpServer())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UN", name: "Unidade", decimals: 0 })
      .expect(201);

    const criado = await request(h.app.getHttpServer())
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({ sku: "EST-001", name: "Arroz 5kg", unitId: unidade.body.id })
      .expect(201);
    produto = criado.body.id;

    const cd = await request(h.app.getHttpServer())
      .post(`${api}/inventory/warehouses`)
      .set("Authorization", auth)
      .send({ branchId, code: "CD", name: "Centro de distribuição", isDefault: true })
      .expect(201);
    deposito = cd.body.id;
  });

  const lancar = (corpo: Record<string, unknown>) =>
    request(h.app.getHttpServer())
      .post(`${api}/inventory/moves`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito, productId: produto, ...corpo });

  const saldoDoProduto = async (): Promise<string> => {
    const res = await request(h.app.getHttpServer())
      .get(`${api}/inventory/balances?productId=${produto}`)
      .set("Authorization", auth)
      .expect(200);
    return res.body[0]?.quantity ?? "0";
  };

  describe("o gate de modulo age no backend", () => {
    it("empresa sem o modulo recebe 403, e nao a lista", async () => {
      // Esconder o item no menu e consequencia, nunca a protecao.
      const outra = await seedUser(h.db, { role: "owner" });
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: outra.email, password: outra.password })
        .expect(200);

      await request(h.app.getHttpServer())
        .get(`${api}/inventory/warehouses`)
        .set("Authorization", `Bearer ${body.accessToken}`)
        .expect(403);
    });
  });

  describe("movimento", () => {
    it("entrada soma no saldo, e o saldo volta na resposta", async () => {
      const res = await lancar({ kind: "in", quantity: "10", unitCost: "5.00" }).expect(201);
      expect(res.body.saldoDepois).toBe("10.000000");
      expect(await saldoDoProduto()).toBe("10.000000");
    });

    it("saida subtrai", async () => {
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      await lancar({ kind: "out", quantity: "4" }).expect(201);
      expect(await saldoDoProduto()).toBe("6.000000");
    });

    it("a unidade decide o que e quantidade legitima", async () => {
      // A ponte com o Cadastros em acao: "UN" tem zero casas, entao meia peca
      // nao entra. Sem esta conferencia, 0,5 peca entra por uma importacao e a
      // contagem nunca mais fecha.
      const res = await lancar({ kind: "in", quantity: "0.5" }).expect(400);
      expect(res.body.message).toMatch(/fração/i);
    });

    it("produto de outra empresa nao existe para esta", async () => {
      const res = await lancar({
        kind: "in",
        quantity: "1",
        productId: "01a09999-9999-7999-8999-999999999999",
      }).expect(404);
      expect(res.body.message).toMatch(/não encontrado/i);
    });

    it("saida nao leva custo unitario: ela consome o custo medio", async () => {
      const res = await lancar({ kind: "out", quantity: "1", unitCost: "3.00" }).expect(400);
      expect(res.body.message).toMatch(/custo médio/i);
    });

    it("data no futuro e recusada antes de virar movimento", async () => {
      const amanha = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      await lancar({ kind: "in", quantity: "1", occurredAt: amanha }).expect(400);
    });
  });

  describe("estorno", () => {
    it("desfaz com OUTRO movimento, e os dois ficam no historico", async () => {
      const entrada = await lancar({ kind: "in", quantity: "10" }).expect(201);

      const estorno = await request(h.app.getHttpServer())
        .post(`${api}/inventory/moves/${entrada.body.id}/reverse`)
        .set("Authorization", auth)
        .send({ reason: "lançado no depósito errado" })
        .expect(201);
      expect(estorno.body.saldoDepois).toBe("0.000000");

      const historico = await request(h.app.getHttpServer())
        .get(`${api}/inventory/products/${produto}/history`)
        .set("Authorization", auth)
        .expect(200);
      expect(historico.body).toHaveLength(2);
      expect(historico.body.map((l: { kind: string }) => l.kind).sort()).toEqual(["in", "out"]);
    });

    it("estornar duas vezes nao desfaz o desfazer", async () => {
      const entrada = await lancar({ kind: "in", quantity: "10" }).expect(201);
      const rota = `${api}/inventory/moves/${entrada.body.id}/reverse`;
      await request(h.app.getHttpServer())
        .post(rota)
        .set("Authorization", auth)
        .send({})
        .expect(201);
      const segunda = await request(h.app.getHttpServer())
        .post(rota)
        .set("Authorization", auth)
        .send({})
        .expect(400);
      expect(segunda.body.message).toMatch(/já foi estornado/i);
    });
  });

  describe("permissao", () => {
    it("quem lanca entrada nao ajusta saldo", async () => {
      // Ajuste e o movimento que muda o saldo sem documento por tras: e por ele
      // que uma diferenca some. O piso do manifesto e gerencia, e nenhuma
      // concessao pode baixa-lo.
      const operador = await seedUser(h.db, { role: "operator", companyId });
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: operador.email, password: operador.password })
        .expect(200);
      const dele = `Bearer ${body.accessToken}`;

      await request(h.app.getHttpServer())
        .post(`${api}/inventory/moves`)
        .set("Authorization", dele)
        .send({ warehouseId: deposito, productId: produto, kind: "in", quantity: "1" })
        .expect(201);

      await request(h.app.getHttpServer())
        .post(`${api}/inventory/adjustments`)
        .set("Authorization", dele)
        .send({ warehouseId: deposito, productId: produto, kind: "adjust_in", quantity: "1" })
        .expect(403);
    });
  });

  describe("reconciliacao", () => {
    it("com o saldo mantido pelo gatilho, nao ha divergencia a relatar", async () => {
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      await lancar({ kind: "out", quantity: "3" }).expect(201);

      const res = await request(h.app.getHttpServer())
        .post(`${api}/inventory/reconcile`)
        .set("Authorization", auth)
        .send({ fix: false })
        .expect(201);

      expect(res.body.divergentes).toHaveLength(0);
      expect(res.body.conferidos).toBeGreaterThan(0);
    });

    it("um saldo adulterado por fora e ENCONTRADO, e corrigido a partir do livro", async () => {
      // O caso que justifica a rotina existir: banco restaurado de backup
      // parcial, ou carga feita fora da aplicacao. O livro e a verdade; o saldo
      // e que se reescreve.
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      await h.db.execute(
        sql`UPDATE inventory_balances SET quantity = 999 WHERE company_id = ${companyId}`,
      );

      const relatorio = await request(h.app.getHttpServer())
        .post(`${api}/inventory/reconcile`)
        .set("Authorization", auth)
        .send({ fix: true })
        .expect(201);

      expect(relatorio.body.divergentes).toHaveLength(1);
      expect(relatorio.body.corrigidos).toBe(1);
      expect(await saldoDoProduto()).toBe("10.000000");
    });
  });
});
