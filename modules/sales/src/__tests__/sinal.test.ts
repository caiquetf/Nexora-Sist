import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  branches,
  companies,
  motivoDoBanco,
  withTenantTransaction,
  type Database,
} from "@nexora/core";
import { orderDeposits, orders } from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * O sinal da encomenda: o que o BANCO recusa.
 *
 * Cada caso tenta o estado proibido direto, inclusive pelo dono das tabelas -
 * o caminho que a aplicacao nao usa. Se so o servico conferisse, estes casos
 * passariam (CLAUDE.md, defeito 6).
 */
describe("sinal de encomenda", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let filial: string;
  let cliente: string;
  const usuario = uuidv7();

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    const criadas = await admin
      .insert(companies)
      .values([
        { legalName: "Casa Sao Bento", document: "11111111000111" },
        { legalName: "Globex S/A", document: "22222222000122" },
      ])
      .returning();
    acme = criadas[0]!.id;
    globex = criadas[1]!.id;
    const [f] = await admin
      .insert(branches)
      .values({ companyId: acme, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    filial = f!.id;
    cliente = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${cliente}, ${acme}, ARRAY['customer']::text[], 'company', 'Maria')
    `);
  });

  async function pedido(status: string, total = "100"): Promise<string> {
    const id = uuidv7();
    await admin.insert(orders).values({
      id,
      companyId: acme,
      branchId: filial,
      customerId: cliente,
      status,
      itemsTotal: total,
      discount: "0",
      addition: "0",
      freight: "0",
      total,
      issuedAt: new Date(),
    });
    return id;
  }

  async function lancar(
    orderId: string,
    kind: "deposit" | "refund",
    amount: string,
    quem: Database = admin,
  ) {
    const linha = {
      id: uuidv7(),
      companyId: acme,
      orderId,
      kind,
      amount,
      method: "pix",
      createdBy: usuario,
    };
    if (quem === admin) return admin.insert(orderDeposits).values(linha);
    return withTenantTransaction(db, acme, (tx) => tx.insert(orderDeposits).values(linha), usuario);
  }

  /** A recusa, pelo motivo que o BANCO deu - e nao pela mensagem do Drizzle. */
  async function recusa(acao: Promise<unknown>, motivo: RegExp): Promise<void> {
    const erro = await acao.then(
      () => null,
      (e: unknown) => e,
    );
    expect(erro, "deveria ter sido recusado").not.toBeNull();
    expect(motivoDoBanco(erro)).toMatch(motivo);
  }

  async function pago(orderId: string): Promise<string> {
    const { rows } = await admin.execute<{ deposit_total: string }>(
      sql`SELECT deposit_total FROM sales_orders WHERE id = ${orderId}`,
    );
    return rows[0]!.deposit_total;
  }

  it("o gatilho soma o sinal, liquido das devolucoes", async () => {
    const id = await pedido("confirmed");
    await lancar(id, "deposit", "30", db);
    await lancar(id, "deposit", "20", db);
    await lancar(id, "refund", "15", db);
    expect(Number(await pago(id))).toBe(35);
  });

  it("orcamento e venda concluida nao recebem sinal", async () => {
    await recusa(lancar(await pedido("quote"), "deposit", "10"), /sinal so em pedido confirmado/);
    await recusa(
      lancar(await pedido("fulfilled"), "deposit", "10"),
      /sinal so em pedido confirmado/,
    );
  });

  it("sinal acima do total e recusado, mesmo pelo dono do banco", async () => {
    const id = await pedido("confirmed", "100");
    await lancar(id, "deposit", "80");
    await recusa(lancar(id, "deposit", "30"), /sales_orders_sinal_check/);
    expect(Number(await pago(id))).toBe(80);
  });

  it("devolver mais do que entrou e recusado", async () => {
    const id = await pedido("confirmed");
    await lancar(id, "deposit", "40");
    await recusa(lancar(id, "refund", "41"), /devolucao maior que o sinal/);
  });

  it("cancelado ainda devolve; concluido nao", async () => {
    const cancelado = await pedido("confirmed");
    await lancar(cancelado, "deposit", "40");
    await admin.execute(sql`UPDATE sales_orders SET status = 'cancelled' WHERE id = ${cancelado}`);
    await lancar(cancelado, "refund", "40");
    expect(Number(await pago(cancelado))).toBe(0);

    const concluido = await pedido("confirmed");
    await lancar(concluido, "deposit", "40");
    await admin.execute(sql`UPDATE sales_orders SET status = 'fulfilled' WHERE id = ${concluido}`);
    await recusa(lancar(concluido, "refund", "10"), /devolucao de sinal so em/);
  });

  it("deposit_total nao se escreve a mao: so os sinais o movem", async () => {
    const id = await pedido("confirmed");
    await recusa(
      admin.execute(sql`UPDATE sales_orders SET deposit_total = 50 WHERE id = ${id}`),
      /mantido pelos sinais/,
    );
  });

  it("o sinal e append-only: nem UPDATE nem DELETE", async () => {
    const id = await pedido("confirmed");
    await lancar(id, "deposit", "10");
    await recusa(admin.execute(sql`UPDATE sales_order_deposits SET amount = 1`), /append-only/);
    await recusa(admin.execute(sql`DELETE FROM sales_order_deposits`), /append-only/);
  });

  it("o total do pedido nao desce abaixo do sinal ja recebido", async () => {
    const id = await pedido("confirmed", "100");
    await lancar(id, "deposit", "60");
    await recusa(
      admin.execute(sql`UPDATE sales_orders SET total = 50 WHERE id = ${id}`),
      /sales_orders_sinal_check/,
    );
  });

  it("sinais simultaneos nao passam juntos do total, e o total bate com as linhas", async () => {
    // Por conexoes diferentes, e muitos de uma vez: e isso que exercita a trava
    // da venda. Uma conferencia na aplicacao deixaria passar mais do que cabe;
    // um gatilho sem trava somaria com uma fotografia velha e perderia sinal.
    const id = await pedido("confirmed", "100");
    const resultados = await Promise.allSettled(
      Array.from({ length: 10 }, () => lancar(id, "deposit", "15", db)),
    );
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(6);
    const { rows } = await admin.execute<{ soma: string }>(
      sql`SELECT COALESCE(sum(amount), 0) AS soma FROM sales_order_deposits WHERE order_id = ${id}`,
    );
    expect(Number(await pago(id))).toBe(90);
    expect(Number(rows[0]!.soma)).toBe(90);
  });

  it("a outra empresa nao ve o sinal, nem lanca no pedido alheio", async () => {
    const id = await pedido("confirmed");
    await lancar(id, "deposit", "10");
    const vistos = await withTenantTransaction(
      db,
      globex,
      (tx) => tx.select().from(orderDeposits),
      usuario,
    );
    expect(vistos).toHaveLength(0);
    await expect(
      withTenantTransaction(
        db,
        globex,
        (tx) =>
          tx.insert(orderDeposits).values({
            id: uuidv7(),
            companyId: globex,
            orderId: id,
            kind: "deposit",
            amount: "10",
            method: "cash",
          }),
        usuario,
      ),
    ).rejects.toThrow();
  });
});
