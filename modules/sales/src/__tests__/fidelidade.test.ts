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
import {
  estornarNaTransacao,
  FidelidadeService,
  ganharNaTransacao,
  programaNaTransacao,
  resgatarNaTransacao,
} from "../application/fidelidade.service.js";
import { loyaltyCards, loyaltyEntries, loyaltyProgram, orders } from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * Cartao fidelidade: o que o BANCO recusa.
 *
 * Cada caso tenta o estado proibido direto, inclusive pelo dono das tabelas -
 * o caminho que a aplicacao nao usa. Selo a mais, premio sem selo, saldo
 * escrito a mao: se so o servico conferisse, estes casos passariam (CLAUDE.md,
 * defeito 6).
 */
describe("cartao fidelidade no banco", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let filial: string;
  let maria: string;
  let jose: string;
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
    maria = uuidv7();
    jose = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${maria}, ${acme}, ARRAY['customer']::text[], 'individual', 'Maria'),
             (${jose}, ${acme}, ARRAY['customer']::text[], 'individual', 'Jose')
    `);
    await admin.insert(loyaltyProgram).values({ companyId: acme, isActive: true });
  });

  async function venda(
    total: string,
    extra: Partial<typeof orders.$inferInsert> = {},
  ): Promise<string> {
    const id = uuidv7();
    await admin.insert(orders).values({
      id,
      companyId: acme,
      branchId: filial,
      customerId: maria,
      status: "fulfilled",
      itemsTotal: total,
      discount: "0",
      addition: "0",
      freight: "0",
      total,
      issuedAt: new Date(),
      ...extra,
    });
    return id;
  }

  function lancar(
    orderId: string,
    kind: "earn" | "redeem" | "unearn" | "restore",
    stamps: number,
    customerId = maria,
  ) {
    return admin.insert(loyaltyEntries).values({
      id: uuidv7(),
      companyId: acme,
      customerId,
      orderId,
      kind,
      stamps,
      createdBy: usuario,
    });
  }

  async function recusa(acao: Promise<unknown>, motivo: RegExp): Promise<void> {
    const erro = await acao.then(
      () => null,
      (e: unknown) => e,
    );
    expect(erro, "deveria ter sido recusado").not.toBeNull();
    expect(motivoDoBanco(erro)).toMatch(motivo);
  }

  async function selos(customerId = maria): Promise<number> {
    const { rows } = await admin.execute<{ stamps: number }>(
      sql`SELECT stamps FROM sales_loyalty_cards WHERE customer_id = ${customerId}`,
    );
    return rows[0]?.stamps ?? 0;
  }

  it("o selo e calculado pelo banco: o numero que a aplicacao manda nao vale", async () => {
    await lancar(await venda("250"), "earn", 99);
    expect(await selos()).toBe(2);
    await lancar(await venda("100"), "earn", 1);
    expect(await selos()).toBe(3);
  });

  it("compra abaixo do passo, com desconto de pagamento ou nao concluida nao ganha selo", async () => {
    await recusa(lancar(await venda("99.99"), "earn", 1), /abaixo de/);
    await recusa(
      lancar(await venda("300", { paymentDiscount: "30" }), "earn", 3),
      /desconto de pagamento/,
    );
    await recusa(lancar(await venda("300", { status: "confirmed" }), "earn", 3), /concluida/);
  });

  it("programa desligado nao da selo nem premio", async () => {
    await admin.update(loyaltyProgram).set({ isActive: false });
    await recusa(lancar(await venda("300"), "earn", 3), /desligado/);
  });

  it("um selo por venda: o segundo lancamento e recusado", async () => {
    const id = await venda("300");
    await lancar(id, "earn", 3);
    await recusa(lancar(id, "earn", 3), /uq_sales_loyalty_entry_por_venda/);
    expect(await selos()).toBe(3);
  });

  it("o selo nao cai no cartao de outra pessoa da mesma empresa", async () => {
    await recusa(lancar(await venda("300"), "earn", 3, jose), /sales_loyalty_entries_venda_fk/);
  });

  it("premio sem selo suficiente, com selo de menos ou sem o desconto na venda, e recusado", async () => {
    await lancar(await venda("900"), "earn", 9);
    await recusa(lancar(await venda("0", { loyaltyDiscount: "150" }), "redeem", 10), /tem 9 selos/);
    await lancar(await venda("100"), "earn", 1);
    await recusa(
      lancar(await venda("0", { loyaltyDiscount: "150" }), "redeem", 5),
      /exatamente 10/,
    );
    await recusa(lancar(await venda("50"), "redeem", 10), /desconto do premio/);
    await recusa(
      lancar(await venda("0", { loyaltyDiscount: "150.01" }), "redeem", 10),
      /desconto do premio/,
    );
    await lancar(await venda("0", { loyaltyDiscount: "150" }), "redeem", 10);
    expect(await selos()).toBe(0);
  });

  it("o livro e append-only e o cartao so muda pelo livro", async () => {
    await lancar(await venda("300"), "earn", 3);
    await recusa(admin.execute(sql`UPDATE sales_loyalty_entries SET stamps = 30`), /append-only/);
    await recusa(admin.execute(sql`DELETE FROM sales_loyalty_entries`), /append-only/);
    await recusa(
      admin.execute(sql`UPDATE sales_loyalty_cards SET stamps = 50`),
      /mantido pelos lancamentos/,
    );
    await recusa(admin.execute(sql`DELETE FROM sales_loyalty_cards`), /mantido pelos lancamentos/);
    await recusa(
      admin.insert(loyaltyCards).values({ companyId: acme, customerId: jose, stamps: 10 }),
      /mantido pelos lancamentos/,
    );
    expect(await selos()).toBe(3);
  });

  it("a venda com lancamento nao muda total, cliente nem premio", async () => {
    const id = await venda("300");
    await lancar(id, "earn", 3);
    await recusa(
      admin.execute(sql`UPDATE sales_orders SET total = 5000 WHERE id = ${id}`),
      /nao muda total/,
    );
    await recusa(
      admin.execute(sql`UPDATE sales_orders SET customer_id = ${jose} WHERE id = ${id}`),
      /nao muda total/,
    );
    // O status continua livre: e a devolucao.
    await admin.execute(sql`UPDATE sales_orders SET status = 'returned' WHERE id = ${id}`);
  });

  it("estorno so na devolucao, e nunca mais do que a venda moveu", async () => {
    const id = await venda("300");
    await lancar(id, "earn", 3);
    await recusa(lancar(id, "unearn", 3), /devolvida/);
    await admin.execute(sql`UPDATE sales_orders SET status = 'returned' WHERE id = ${id}`);
    await recusa(lancar(id, "unearn", 4), /maior que os selos/);
    await recusa(lancar(id, "restore", 1), /exatamente os selos usados/);
    await lancar(id, "unearn", 3);
    expect(await selos()).toBe(0);
  });

  it("o saldo nunca fica negativo, por nenhum caminho", async () => {
    const id = await venda("300");
    await lancar(id, "earn", 3);
    // O premio usa os selos (com mais 7 de outra venda), e a venda que os deu volta.
    await lancar(await venda("700"), "earn", 7);
    await lancar(await venda("0", { loyaltyDiscount: "150" }), "redeem", 10);
    await admin.execute(sql`UPDATE sales_orders SET status = 'returned' WHERE id = ${id}`);
    await recusa(lancar(id, "unearn", 3), /sales_loyalty_cards_saldo_check/);
  });

  it("pela aplicacao, a RLS esconde o cartao e o programa da outra empresa", async () => {
    await lancar(await venda("300"), "earn", 3);
    const daGlobex = await withTenantTransaction(
      db,
      globex,
      async (tx) => ({
        cartoes: await tx.select().from(loyaltyCards),
        programas: await tx.select().from(loyaltyProgram),
      }),
      usuario,
    );
    expect(daGlobex.cartoes).toHaveLength(0);
    expect(daGlobex.programas).toHaveLength(0);
  });

  it("o servico le o cartao, o livro e a lista, e grava a regra", async () => {
    const catalogo = {
      async cliente(_c: string, id: string) {
        return id === maria ? { id, name: "Maria" } : null;
      },
    } as never;
    const servico = new FidelidadeService(db, catalogo);
    const ator = { companyId: acme, userId: usuario };
    const id = await venda("1000");
    await lancar(id, "earn", 10);

    expect(await servico.cartao(ator, maria)).toMatchObject({ stamps: 10, premioDisponivel: true });
    await expect(servico.cartao(ator, uuidv7())).rejects.toMatchObject({ status: 404 });
    const livro = await servico.lancamentos(ator, maria);
    expect(livro).toEqual([expect.objectContaining({ orderId: id, kind: "earn", stamps: 10 })]);
    const lista = await servico.cartoes(ator, { page: 1, pageSize: 10 });
    expect(lista.total).toBe(1);
    expect(lista.items[0]).toMatchObject({ customerName: "Maria", stamps: 10 });

    const regra = await servico.definirPrograma(ator, {
      isActive: true,
      stepAmount: "50",
      stampsForReward: 5,
      rewardAmount: "80",
    });
    expect(regra).toMatchObject({ stampsForReward: 5 });
    expect(Number(regra.stepAmount)).toBe(50);
    expect(await servico.cartao(ator, maria)).toMatchObject({ premioDisponivel: true });
  });
  it("as funcoes que a venda usa: ganham, resgatam e estornam pelo livro", async () => {
    const ator = { companyId: acme, userId: usuario };
    const naAcme = <T>(f: Parameters<typeof withTenantTransaction<T>>[2]) =>
      withTenantTransaction(db, acme, f, usuario);

    // Abaixo do passo e com desconto de pagamento: zero, sem lancamento e sem erro.
    const pouco = await venda("99");
    expect(
      await naAcme((tx) =>
        ganharNaTransacao(tx, ator, {
          id: pouco,
          customerId: maria,
          total: "99",
          paymentDiscount: "0",
        }),
      ),
    ).toBe(0);
    const comPix = await venda("500", { paymentDiscount: "50" });
    expect(
      await naAcme((tx) =>
        ganharNaTransacao(tx, ator, {
          id: comPix,
          customerId: maria,
          total: "500",
          paymentDiscount: "50",
        }),
      ),
    ).toBe(0);

    // R$ 1.050 numa compra: 10 selos, e os R$ 50 nao sobram para a proxima.
    const grande = await venda("1050");
    expect(
      await naAcme((tx) =>
        ganharNaTransacao(tx, ator, {
          id: grande,
          customerId: maria,
          total: "1050",
          paymentDiscount: "0",
        }),
      ),
    ).toBe(10);
    expect(await selos()).toBe(10);

    const premio = await venda("0", { loyaltyDiscount: "150" });
    await naAcme((tx) => resgatarNaTransacao(tx, ator, { id: premio, customerId: maria }, 10));
    expect(await selos()).toBe(0);

    // A venda do premio volta: os 10 selos voltam, uma vez so.
    await admin.execute(sql`UPDATE sales_orders SET status = 'returned' WHERE id = ${premio}`);
    await naAcme((tx) => estornarNaTransacao(tx, ator, { id: premio, customerId: maria }));
    await naAcme((tx) => estornarNaTransacao(tx, ator, { id: premio, customerId: maria }));
    expect(await selos()).toBe(10);

    // A venda grande volta depois de os selos terem sido gastos em parte: sai o
    // que o cartao tem, e a devolucao nao trava.
    await lancar(await venda("0", { loyaltyDiscount: "150" }), "redeem", 10);
    await lancar(await venda("400"), "earn", 4);
    await admin.execute(sql`UPDATE sales_orders SET status = 'returned' WHERE id = ${grande}`);
    await naAcme((tx) => estornarNaTransacao(tx, ator, { id: grande, customerId: maria }));
    await naAcme((tx) => estornarNaTransacao(tx, ator, { id: grande, customerId: maria }));
    expect(await selos()).toBe(0);
  });

  it("sem regra gravada, o programa e o padrao da loja, desligado; desligado nao da selo", async () => {
    const outra = await withTenantTransaction(
      db,
      globex,
      (tx) => programaNaTransacao(tx, globex),
      usuario,
    );
    expect(outra).toEqual({
      isActive: false,
      stepAmount: "100",
      stampsForReward: 10,
      rewardAmount: "150",
    });
    await admin.update(loyaltyProgram).set({ isActive: false });
    const id = await venda("300");
    const dados = await withTenantTransaction(
      db,
      acme,
      (tx) =>
        ganharNaTransacao(
          tx,
          { companyId: acme, userId: usuario },
          { id, customerId: maria, total: "300", paymentDiscount: "0" },
        ),
      usuario,
    );
    expect(dados).toBe(0);
    expect(await selos()).toBe(0);
  });
});
