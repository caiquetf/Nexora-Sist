import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  companies,
  motivoDoBanco,
  userCompanyAccess,
  users,
  withTenantTransaction,
  type Database,
} from "@nexora/core";
import { DescontosService } from "../application/descontos.service.js";
import { discountPolicy, discountUserLimits } from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * Limites de desconto: o que o BANCO recusa, e o servico por cima.
 *
 * A metade adversaria grava pelo dono das tabelas, por fora da RLS: o limite
 * para uma pessoa que nao e desta empresa, o percentual fora da faixa.
 */
describe("limites de desconto no banco", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let daAcme: string;
  let daGlobex: string;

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
    const pessoas = await admin
      .insert(users)
      .values([
        { email: "a@x.com", name: "Ana", passwordHash: "x", sessionNonce: uuidv7() },
        { email: "g@x.com", name: "Gil", passwordHash: "x", sessionNonce: uuidv7() },
      ])
      .returning();
    daAcme = pessoas[0]!.id;
    daGlobex = pessoas[1]!.id;
    await admin.insert(userCompanyAccess).values([
      { userId: daAcme, companyId: acme, role: "operator" },
      { userId: daGlobex, companyId: globex, role: "operator" },
    ]);
  });

  async function recusa(acao: () => Promise<unknown>, motivo: RegExp): Promise<void> {
    const erro = await acao().then(
      () => null,
      (e: unknown) => e,
    );
    expect(erro, "o banco aceitou o que devia recusar").not.toBeNull();
    expect(motivoDoBanco(erro)).toMatch(motivo);
  }

  it("limite para quem nao e da empresa e recusado pela chave do vinculo", async () => {
    await recusa(
      () =>
        admin
          .insert(discountUserLimits)
          .values({ companyId: acme, userId: daGlobex, limitPercent: "50" }),
      /fk_sales_discount_user_limit_vinculo/,
    );
  });

  it("percentual fora de 0 a 100 e recusado, no padrao e na pessoa", async () => {
    await recusa(
      () => admin.insert(discountPolicy).values({ companyId: acme, defaultLimitPercent: "101" }),
      /sales_discount_policy_limite_check/,
    );
    await recusa(
      () =>
        admin
          .insert(discountUserLimits)
          .values({ companyId: acme, userId: daAcme, limitPercent: "-1" }),
      /sales_discount_user_limits_check/,
    );
  });

  it("a pessoa que sai da empresa leva o limite junto", async () => {
    await admin
      .insert(discountUserLimits)
      .values({ companyId: acme, userId: daAcme, limitPercent: "20" });
    await admin.execute(
      sql`DELETE FROM user_company_access WHERE user_id = ${daAcme} AND company_id = ${acme}`,
    );
    const sobra = await admin.select().from(discountUserLimits);
    expect(sobra).toEqual([]);
  });

  it("pela aplicacao, a RLS esconde a politica da outra empresa", async () => {
    await admin.insert(discountPolicy).values({ companyId: globex, defaultLimitPercent: "30" });
    const vistas = await withTenantTransaction(db, acme, (tx) => tx.select().from(discountPolicy));
    expect(vistas).toEqual([]);
  });

  it("o servico lista so as pessoas da empresa, com o padrao aplicado", async () => {
    const servico = new DescontosService(db);
    const ator = { companyId: acme, userId: daAcme };
    await servico.definirPadrao(ator, "7.5");
    const politica = await servico.politica(ator);
    expect(politica.pessoas.map((p) => p.name)).toEqual(["Ana"]);
    expect(Number(politica.pessoas[0]!.limitPercent)).toBe(7.5);
    expect(politica.pessoas[0]!.proprio).toBe(false);

    await servico.definirDaPessoa(ator, daAcme, null);
    expect((await servico.politica(ator)).pessoas[0]).toMatchObject({
      limitPercent: null,
      proprio: true,
    });
    await expect(servico.definirDaPessoa(ator, daGlobex, "10")).rejects.toMatchObject({
      status: 404,
    });
  });
  it("sem politica gravada o padrao e zero; o dono aparece sem limite e nao se configura", async () => {
    const servico = new DescontosService(db);
    const ator = { companyId: acme, userId: daAcme };
    const dono = (
      await admin
        .insert(users)
        .values({ email: "d@x.com", name: "Dora", passwordHash: "x", sessionNonce: uuidv7() })
        .returning()
    )[0]!.id;
    await admin.insert(userCompanyAccess).values({ userId: dono, companyId: acme, role: "owner" });

    const politica = await servico.politica(ator);
    expect(politica.defaultLimitPercent).toBe("0");
    expect(politica.pessoas.find((p) => p.userId === dono)).toMatchObject({
      limitPercent: null,
      proprio: false,
    });
    expect(Number(politica.pessoas.find((p) => p.userId === daAcme)!.limitPercent)).toBe(0);
    await expect(servico.definirDaPessoa(ator, dono, "10")).rejects.toMatchObject({ status: 400 });

    await servico.definirDaPessoa(ator, daAcme, "3");
    await servico.voltarAoPadrao(ator, daAcme);
    expect((await servico.politica(ator)).pessoas.find((p) => p.userId === daAcme)!.proprio).toBe(
      false,
    );
  });
  it("o desconto de pagamento: servico grava e le, e o banco recusa forma e percentual invalidos", async () => {
    const servico = new DescontosService(db);
    const ator = { companyId: acme, userId: daAcme };
    expect((await servico.politica(ator)).paymentDiscountPercent).toBe("0");

    const gravada = await servico.definirPagamento(ator, "10", ["cash", "pix"]);
    expect(Number(gravada.paymentDiscountPercent)).toBe(10);
    expect(gravada.paymentDiscountMethods).toEqual(["cash", "pix"]);
    await servico.definirPagamento(ator, "5", ["pix"]);
    expect((await servico.politica(ator)).paymentDiscountMethods).toEqual(["pix"]);

    // Pelo dono das tabelas, por fora da aplicacao.
    await recusa(
      () =>
        admin.execute(
          sql`UPDATE sales_discount_policy SET payment_discount_methods = ARRAY['boleto'] WHERE company_id = ${acme}`,
        ),
      /pagamento_check/,
    );
    await recusa(
      () =>
        admin.execute(
          sql`UPDATE sales_discount_policy SET payment_discount_percent = 100.01 WHERE company_id = ${acme}`,
        ),
      /pagamento_check/,
    );
    await recusa(
      () =>
        admin.execute(sql`
          INSERT INTO sales_orders (id, company_id, branch_id, customer_id, salesperson_id, status,
            payment_discount)
          VALUES (${uuidv7()}, ${acme}, ${uuidv7()}, ${uuidv7()}, ${daAcme}, 'quote', -1)`),
      /desconto_de_pagamento_check/,
    );
  });
});
