import { branches, companyModules } from "@nexora/core";
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Quebra e avaria.
 *
 * A loja de imagens de gesso perde peca toda semana. O que se prova aqui: a
 * quebra baixa o saldo, carrega o custo do dia - e nao o que alguem digitou -,
 * exige motivo em qualquer caminho, e so quem pode ajustar saldo registra.
 */
describe("quebra e avaria no estoque", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let deposito: string;
  let produto: string;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  const servidor = () => h.app.getHttpServer();

  beforeEach(async () => {
    await h.reset();
    const user = await seedUser(h.db, { role: "owner" });
    companyId = user.companyId;
    const [filial] = await h.db
      .insert(branches)
      .values({ companyId, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    const { body } = await request(servidor())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    auth = `Bearer ${body.accessToken}`;
    for (const moduleId of ["registry", "inventory"]) {
      await h.db
        .insert(companyModules)
        .values({ companyId, moduleId, isActive: true, activatedAt: new Date() });
    }
    const un = await request(servidor())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UNT", name: "Unidade" })
      .expect(201);
    produto = (
      await request(servidor())
        .post(`${api}/registry/products`)
        .set("Authorization", auth)
        .send({ sku: "IMG-SB-15", name: "Imagem São Bento 15 cm", unitId: un.body.id })
        .expect(201)
    ).body.id;
    deposito = (
      await request(servidor())
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", auth)
        .send({ branchId: filial!.id, code: "LOJA", name: "Loja", isDefault: true })
        .expect(201)
    ).body.id;

    // 10 pecas a 20,00.
    await request(servidor())
      .post(`${api}/inventory/moves`)
      .set("Authorization", auth)
      .send({
        warehouseId: deposito,
        productId: produto,
        kind: "in",
        quantity: "10",
        unitCost: "20",
      })
      .expect(201);
  });

  const quebrar = (corpo: Record<string, unknown>, token = auth) =>
    request(servidor())
      .post(`${api}/inventory/losses`)
      .set("Authorization", token)
      .send({ warehouseId: deposito, productId: produto, ...corpo });

  const relatorio = (de: string, ate: string) =>
    request(servidor())
      .get(`${api}/inventory/losses?from=${de}&to=${ate}`)
      .set("Authorization", auth);

  // "Hoje" em Brasilia, como o relatorio. `toISOString` daria o dia em UTC, e
  // entre 21h e meia-noite o teste procuraria a quebra no dia seguinte.
  const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

  it("baixa o saldo e guarda o custo medio do dia", async () => {
    const res = await quebrar({ quantity: "2", reason: "Caiu da prateleira" }).expect(201);
    expect(res.body.saldoDepois).toBe("8.000000");

    // Uma compra cara DEPOIS da quebra mexe na media e nao no valor da quebra.
    await request(servidor())
      .post(`${api}/inventory/moves`)
      .set("Authorization", auth)
      .send({
        warehouseId: deposito,
        productId: produto,
        kind: "in",
        quantity: "8",
        unitCost: "80",
      })
      .expect(201);

    const rel = await relatorio(hoje(), hoje()).expect(200);
    expect(rel.body.items).toHaveLength(1);
    expect(rel.body.items[0]).toMatchObject({
      sku: "IMG-SB-15",
      quantity: "2.000000",
      unitCost: "20.000000",
      total: "40.000000",
      reason: "Caiu da prateleira",
      reversed: false,
    });
    expect(rel.body.totalCost).toBe("40.000000");
  });

  it("exige o motivo pela rota", async () => {
    const res = await quebrar({ quantity: "1", reason: "" }).expect(400);
    expect(res.body.details).toContainEqual(expect.objectContaining({ field: "reason" }));
  });

  it("o banco recusa quebra sem motivo, por qualquer caminho", async () => {
    await expect(
      h.db.execute(sql`
        INSERT INTO inventory_moves (id, company_id, warehouse_id, product_id, kind, quantity)
        VALUES (gen_random_uuid(), ${companyId}, ${deposito}, ${produto}, 'loss', 1)
      `),
    ).rejects.toThrow();
  });

  it("o custo digitado e ignorado: a quebra vale o que o estoque dizia", async () => {
    await h.db.execute(sql`
      INSERT INTO inventory_moves (id, company_id, warehouse_id, product_id, kind, quantity, unit_cost, notes)
      VALUES (gen_random_uuid(), ${companyId}, ${deposito}, ${produto}, 'loss', 1, 9999, 'teste direto')
    `);
    const rel = await relatorio(hoje(), hoje()).expect(200);
    expect(rel.body.items[0].unitCost).toBe("20.000000");
  });

  it("respeita a politica de saldo negativo do deposito", async () => {
    await quebrar({ quantity: "11", reason: "Caixa inteira quebrada" }).expect(409);
  });

  it("a rota generica de movimento nao aceita quebra nem ajuste", async () => {
    // Quem so lanca entrada e saida nao pode dar baixa por quebra, nem ajustar
    // saldo, pela porta dos fundos.
    for (const kind of ["loss", "adjust_out", "transfer_out"]) {
      await request(servidor())
        .post(`${api}/inventory/moves`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: produto, kind, quantity: "1", notes: "x" })
        .expect(400);
    }
  });

  it("operador de balcao nao registra quebra", async () => {
    const operador = await seedUser(h.db, { role: "operator", companyId });
    const { body } = await request(servidor())
      .post(`${api}/auth/login`)
      .send({ email: operador.email, password: operador.password })
      .expect(200);
    await quebrar({ quantity: "1", reason: "Caiu" }, `Bearer ${body.accessToken}`).expect(403);
  });

  it("quebra estornada fica na lista e sai do total; estorno estornado volta a contar", async () => {
    const q = (await quebrar({ quantity: "1", reason: "Lancada no produto errado" })).body;
    await quebrar({ quantity: "3", reason: "Queda" }).expect(201);
    const estorno = await request(servidor())
      .post(`${api}/inventory/moves/${q.id}/reverse`)
      .set("Authorization", auth)
      .send({ reason: "engano" })
      .expect(201);

    let rel = (await relatorio(hoje(), hoje()).expect(200)).body;
    expect(rel.items).toHaveLength(2);
    expect(rel.totalQuantity).toBe("3.000000");
    expect(rel.totalCost).toBe("60.000000");

    await request(servidor())
      .post(`${api}/inventory/moves/${estorno.body.id}/reverse`)
      .set("Authorization", auth)
      .send({ reason: "afinal era quebra" })
      .expect(201);
    rel = (await relatorio(hoje(), hoje()).expect(200)).body;
    expect(rel.totalQuantity).toBe("4.000000");
  });

  it("o periodo segue o horario de Brasilia, e nao o do servidor", async () => {
    // 22h30 de 31/01 em Brasilia e 01h30 de 01/02 em UTC.
    await h.db.execute(sql`
      INSERT INTO inventory_moves
        (id, company_id, warehouse_id, product_id, kind, quantity, notes, occurred_at)
      VALUES (gen_random_uuid(), ${companyId}, ${deposito}, ${produto}, 'loss', 1, 'virada do mes',
              '2026-02-01T01:30:00Z')
    `);
    expect((await relatorio("2026-01-01", "2026-01-31").expect(200)).body.items).toHaveLength(1);
    expect((await relatorio("2026-02-01", "2026-02-28").expect(200)).body.items).toHaveLength(0);
  });

  it("recusa periodo invertido e data que nao existe", async () => {
    await relatorio("2026-03-10", "2026-03-01").expect(400);
    await relatorio("2026-02-30", "2026-03-01").expect(400);
  });
});
