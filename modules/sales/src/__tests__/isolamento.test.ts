import { eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, withTenantTransaction, type Database } from "@nexora/core";
import { orderItems, orders } from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * As duas barreiras, nas tabelas de Vendas.
 *
 * O kernel prova isto para as tabelas dele, e cada modulo para as suas.
 * Repetir aqui nao e desconfianca: as barreiras precisam ser LIGADAS por quem
 * escreve a tabela nova, e nenhuma delas avisa quando falta.
 *
 * Vendas tem um caso proprio: o documento referencia cliente, produto e
 * deposito - tres tabelas de OUTROS modulos. E ali que a chave estrangeira
 * comum deixaria passar a venda de uma empresa apontando para o cliente de
 * outra, com a Row Level Security sem nada a reclamar.
 */
describe("isolamento das tabelas de venda", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let vendaDaAcme: string;
  let clienteDaGlobex: string;
  let produtoDaGlobex: string;
  let filialDaAcme: string;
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
        { legalName: "Acme Ltda", document: "11111111000111" },
        { legalName: "Globex S/A", document: "22222222000122" },
      ])
      .returning();
    acme = criadas[0]!.id;
    globex = criadas[1]!.id;

    const daAcme = await montarEmpresa(acme, "Acme");
    const daGlobex = await montarEmpresa(globex, "Globex");
    filialDaAcme = daAcme.filial;
    clienteDaGlobex = daGlobex.cliente;
    produtoDaGlobex = daGlobex.produto;

    vendaDaAcme = uuidv7();
    await admin.insert(orders).values({
      id: vendaDaAcme,
      companyId: acme,
      branchId: daAcme.filial,
      customerId: daAcme.cliente,
      status: "quote",
      itemsTotal: "100",
      discount: "0",
      addition: "0",
      freight: "0",
      total: "100",
      issuedAt: new Date(),
    });
  });

  it("a venda de uma empresa nao aparece para a outra", async () => {
    const daGlobex = await withTenantTransaction(
      db,
      globex,
      (tx) => tx.select().from(orders),
      usuario,
    );
    expect(daGlobex).toHaveLength(0);

    const daAcme = await withTenantTransaction(db, acme, (tx) => tx.select().from(orders), usuario);
    expect(daAcme).toHaveLength(1);
  });

  it("sem escopo publicado, a leitura devolve VAZIO - e nao tudo", async () => {
    expect(await db.select().from(orders)).toHaveLength(0);
  });

  it("uma venda NAO pode apontar para o cliente de outra empresa", async () => {
    // A chave estrangeira comum garantiria que o cliente existe; nao que ele e
    // da mesma empresa. A linha estaria no escopo certo, e a RLS nao teria nada
    // a reclamar - o vazamento passaria pelas duas barreiras.
    await expect(
      admin.insert(orders).values({
        id: uuidv7(),
        companyId: acme,
        branchId: filialDaAcme,
        customerId: clienteDaGlobex,
        status: "quote",
        itemsTotal: "0",
        discount: "0",
        addition: "0",
        freight: "0",
        total: "0",
        issuedAt: new Date(),
      }),
    ).rejects.toThrow();
  });

  it("nem para o produto de outra empresa", async () => {
    await expect(
      admin.insert(orderItems).values({
        id: uuidv7(),
        companyId: acme,
        orderId: vendaDaAcme,
        productId: produtoDaGlobex,
        description: "Produto da outra empresa",
        unitCode: "UN",
        quantity: "1",
        unitPrice: "10",
        discount: "0",
        total: "10",
      }),
    ).rejects.toThrow();
  });

  it("o item nao entra com quantidade zero nem preco negativo", async () => {
    for (const invalido of [
      { quantity: "0", unitPrice: "10" },
      { quantity: "1", unitPrice: "-1" },
    ]) {
      await expect(
        admin.insert(orderItems).values({
          id: uuidv7(),
          companyId: acme,
          orderId: vendaDaAcme,
          productId: produtoDaGlobex,
          description: "Item",
          unitCode: "UN",
          discount: "0",
          total: "0",
          ...invalido,
        }),
      ).rejects.toThrow();
    }
  });

  it("status fora da lista nao entra", async () => {
    await expect(
      admin.update(orders).set({ status: "quase_vendido" }).where(eq(orders.id, vendaDaAcme)),
    ).rejects.toThrow();
  });

  it("apagar a venda leva os itens junto, e nao deixa orfao", async () => {
    // `ON DELETE CASCADE` no item: uma linha de pedido sem pedido nao e dado, e
    // aparece em relatorio de faturamento como valor que ninguem explica.
    await admin.insert(orderItems).values({
      id: uuidv7(),
      companyId: acme,
      orderId: vendaDaAcme,
      productId: await produtoDa(acme),
      description: "Item",
      unitCode: "UN",
      quantity: "1",
      unitPrice: "10",
      discount: "0",
      total: "10",
    });
    await admin.delete(orders).where(eq(orders.id, vendaDaAcme));
    expect(await admin.select().from(orderItems)).toHaveLength(0);
  });

  async function produtoDa(companyId: string): Promise<string> {
    const { rows } = await admin.execute<{ id: string }>(
      sql`SELECT id FROM registry_products WHERE company_id = ${companyId} LIMIT 1`,
    );
    return rows[0]!.id;
  }

  async function montarEmpresa(
    companyId: string,
    nome: string,
  ): Promise<{ filial: string; cliente: string; produto: string }> {
    const [filial] = await admin
      .insert(branches)
      .values({ companyId, code: "001", name: `Matriz ${nome}`, isHeadquarters: true })
      .returning();

    const cliente = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${cliente}, ${companyId}, ARRAY['customer']::text[], 'company', ${`Cliente ${nome}`})
    `);

    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${companyId}, 'UNT', 'Unidade', 0)
    `);
    const produto = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text)
      VALUES (${produto}, ${companyId}, 'SKU-1', ${`Produto ${nome}`}, ${unidade}, 'produto')
    `);

    return { filial: filial!.id, cliente, produto };
  }
});
