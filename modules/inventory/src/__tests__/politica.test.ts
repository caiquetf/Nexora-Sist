import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, type Database } from "@nexora/core";
import { moves, warehouses } from "../schema/index.js";
import { bancoAdmin, fecharBancos, limparTudo } from "./support.js";

/**
 * A politica de saldo negativo, feita valer pelo BANCO.
 *
 * Na aplicacao seria uma conferencia ANTES do lancamento, e entre a conferencia
 * e a gravacao cabe outro lancamento: dois pedidos simultaneos de 6 unidades
 * sobre um saldo de 10 passariam os dois, e o estoque terminaria em -2 com a
 * regra "ligada". No gatilho, a decisao acontece dentro da mesma instrucao que
 * soma, com a linha ja bloqueada, e nao ha janela.
 */
describe("politica de saldo negativo", () => {
  let admin: Database;
  let empresa: string;
  let filial: string;
  let produto: string;

  beforeAll(async () => {
    admin = await bancoAdmin();
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    const [criada] = await admin
      .insert(companies)
      .values({ legalName: "Mercado Teste Ltda", document: "11111111000111" })
      .returning();
    empresa = criada!.id;

    const [matriz] = await admin
      .insert(branches)
      .values({ companyId: empresa, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    filial = matriz!.id;

    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${empresa}, 'UNT', 'Unidade', 0)
    `);
    produto = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text)
      VALUES (${produto}, ${empresa}, 'POL-1', 'Produto', ${unidade}, 'produto')
    `);
  });

  it("bloqueia por padrao, e o padrao e bloquear", async () => {
    // Saldo negativo e quase sempre lancamento faltando - a compra que ninguem
    // deu entrada. Deixar passar transforma o numero da tela em palpite, e o
    // problema so aparece no inventario, meses depois.
    const deposito = await criarDeposito("CD", false);
    await lancar(deposito, "in", "3");
    await expect(lancar(deposito, "out", "5")).rejects.toThrow();
    expect(await saldo(deposito)).toBe("3.000000");
  });

  it("permite quando o deposito diz que permite", async () => {
    // Numa loja movimentada a nota de entrada chega depois da venda, e recusar
    // a saida faria a fila parar por um problema administrativo.
    const balcao = await criarDeposito("BALCAO", true);
    await lancar(balcao, "out", "5");
    expect(await saldo(balcao)).toBe("-5.000000");
  });

  it("a politica e POR DEPOSITO: um bloqueia enquanto o outro permite", async () => {
    const cd = await criarDeposito("CD", false);
    const balcao = await criarDeposito("BALCAO", true);
    await expect(lancar(cd, "out", "1")).rejects.toThrow();
    await lancar(balcao, "out", "1");
    expect(await saldo(balcao)).toBe("-1.000000");
  });

  it("o bloqueio nao deixa rastro: o movimento recusado NAO entra no livro", async () => {
    // Um movimento gravado com o saldo recusado deixaria o livro e o saldo
    // discordando - exatamente o que o modulo inteiro existe para impedir.
    const deposito = await criarDeposito("CD", false);
    await expect(lancar(deposito, "out", "1")).rejects.toThrow();
    const { rows } = await admin.execute<{ total: string }>(
      sql`SELECT count(*) AS total FROM inventory_moves WHERE company_id = ${empresa}`,
    );
    expect(Number(rows[0]!.total)).toBe(0);
  });

  async function criarDeposito(code: string, permiteNegativo: boolean): Promise<string> {
    const id = uuidv7();
    await admin.insert(warehouses).values({
      id,
      companyId: empresa,
      branchId: filial,
      code,
      name: code,
      allowNegative: permiteNegativo,
    });
    return id;
  }

  async function lancar(warehouseId: string, kind: string, quantidade: string): Promise<void> {
    await admin.insert(moves).values({
      id: uuidv7(),
      companyId: empresa,
      warehouseId,
      productId: produto,
      kind,
      quantity: quantidade,
      occurredAt: new Date(),
      createdAt: new Date(),
    });
  }

  async function saldo(warehouseId: string): Promise<string> {
    const { rows } = await admin.execute<{ quantity: string }>(sql`
      SELECT quantity FROM inventory_balances
      WHERE company_id = ${empresa} AND warehouse_id = ${warehouseId} AND product_id = ${produto}
    `);
    return rows[0]?.quantity ?? "0";
  }
});
