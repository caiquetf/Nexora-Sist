import { and, eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, withTenantTransaction, type Database } from "@nexora/core";
import {
  purchaseOrderItems,
  purchaseOrders,
  purchaseReceiptItems,
  purchaseReceipts,
} from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * As duas barreiras, nas tabelas de Compras - e a terceira, que so este modulo
 * tem.
 *
 * O kernel prova o isolamento para as tabelas dele, e cada modulo para as suas.
 * Repetir aqui nao e desconfianca: as barreiras precisam ser LIGADAS por quem
 * escreve a tabela nova, e nenhuma delas avisa quando falta.
 *
 * A terceira e o vinculo entre recebimento e pedido: uma linha de recebimento
 * aponta para um item de pedido, e nada na Row Level Security impede que esse
 * item seja de OUTRO pedido da mesma empresa - as duas linhas estao no escopo
 * certo. Quem impede e a chave composta com o `order_id`.
 */
describe("isolamento e chaves das tabelas de compra", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let pedidoDaAcme: string;
  let itemDaAcme: string;
  let cenarioAcme: Cenario;
  let cenarioGlobex: Cenario;
  const usuario = uuidv7();

  interface Cenario {
    filial: string;
    fornecedor: string;
    produto: string;
    deposito: string;
  }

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

    cenarioAcme = await montarEmpresa(acme, "Acme");
    cenarioGlobex = await montarEmpresa(globex, "Globex");

    pedidoDaAcme = await criarPedido(acme, cenarioAcme, "ordered");
    itemDaAcme = await criarItem(acme, pedidoDaAcme, cenarioAcme.produto, "10");
  });

  it("o pedido de uma empresa nao aparece para a outra", async () => {
    const daGlobex = await withTenantTransaction(
      db,
      globex,
      (tx) => tx.select().from(purchaseOrders),
      usuario,
    );
    expect(daGlobex).toHaveLength(0);

    const daAcme = await withTenantTransaction(
      db,
      acme,
      (tx) => tx.select().from(purchaseOrders),
      usuario,
    );
    expect(daAcme).toHaveLength(1);
  });

  it("sem escopo publicado, a leitura devolve VAZIO - e nao tudo", async () => {
    expect(await db.select().from(purchaseOrders)).toHaveLength(0);
    expect(await db.select().from(purchaseReceipts)).toHaveLength(0);
    expect(await db.select().from(purchaseReceiptItems)).toHaveLength(0);
  });

  it("um pedido NAO pode apontar para o fornecedor de outra empresa", async () => {
    // Chave estrangeira comum garantiria que o fornecedor existe; nao que ele e
    // da mesma empresa. A linha estaria no escopo certo, e a RLS nao teria nada
    // a reclamar - o vazamento passaria pelas duas barreiras.
    await expect(
      admin.insert(purchaseOrders).values({
        id: uuidv7(),
        companyId: acme,
        branchId: cenarioAcme.filial,
        supplierId: cenarioGlobex.fornecedor,
        status: "quote",
        itemsTotal: "0",
        discount: "0",
        freight: "0",
        insurance: "0",
        otherCosts: "0",
        total: "0",
        issuedAt: new Date(),
      }),
    ).rejects.toThrow();
  });

  it("nem para o produto, o deposito ou a filial de outra empresa", async () => {
    await expect(
      criarItem(acme, pedidoDaAcme, cenarioGlobex.produto, "1"),
    ).rejects.toThrow();

    await expect(
      admin.insert(purchaseOrders).values({
        id: uuidv7(),
        companyId: acme,
        branchId: cenarioAcme.filial,
        supplierId: cenarioAcme.fornecedor,
        warehouseId: cenarioGlobex.deposito,
        status: "quote",
        itemsTotal: "0",
        discount: "0",
        freight: "0",
        insurance: "0",
        otherCosts: "0",
        total: "0",
        issuedAt: new Date(),
      }),
    ).rejects.toThrow();

    await expect(
      admin.insert(purchaseOrders).values({
        id: uuidv7(),
        companyId: acme,
        branchId: cenarioGlobex.filial,
        supplierId: cenarioAcme.fornecedor,
        status: "quote",
        itemsTotal: "0",
        discount: "0",
        freight: "0",
        insurance: "0",
        otherCosts: "0",
        total: "0",
        issuedAt: new Date(),
      }),
    ).rejects.toThrow();
  });

  it("um recebimento NAO pode dar baixa num item de OUTRO pedido", async () => {
    // O caso que so Compras tem, e que nenhuma das duas barreiras pega: os dois
    // pedidos sao da mesma empresa, entao as duas linhas estao no escopo certo
    // e a RLS aprova as duas. Sem a chave composta com o `order_id`, o
    // recebimento do pedido A abateria a quantidade pedida no pedido B - e o
    // pedido B apareceria como recebido sem nada ter chegado.
    const outroPedido = await criarPedido(acme, cenarioAcme, "ordered");
    const itemDoOutro = await criarItem(acme, outroPedido, cenarioAcme.produto, "5");

    const recebimento = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);

    await expect(
      admin.insert(purchaseReceiptItems).values({
        id: uuidv7(),
        companyId: acme,
        receiptId: recebimento,
        // O cabecalho diz pedido A; a linha tenta o item do pedido B.
        orderId: pedidoDaAcme,
        orderItemId: itemDoOutro,
        productId: cenarioAcme.produto,
        quantity: "1",
        unitCost: "10",
        totalCost: "10",
      }),
    ).rejects.toThrow();
  });

  it("nem mentir sobre o pedido do proprio cabecalho", async () => {
    // A outra metade: a linha diz o pedido B (onde o item de fato esta), mas o
    // recebimento e do pedido A. A chave composta do cabecalho barra.
    const outroPedido = await criarPedido(acme, cenarioAcme, "ordered");
    const itemDoOutro = await criarItem(acme, outroPedido, cenarioAcme.produto, "5");
    const recebimento = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);

    await expect(
      admin.insert(purchaseReceiptItems).values({
        id: uuidv7(),
        companyId: acme,
        receiptId: recebimento,
        orderId: outroPedido,
        orderItemId: itemDoOutro,
        productId: cenarioAcme.produto,
        quantity: "1",
        unitCost: "10",
        totalCost: "10",
      }),
    ).rejects.toThrow();
  });

  it("status fora da lista nao entra", async () => {
    await expect(
      admin
        .update(purchaseOrders)
        .set({ status: "quase_recebido" })
        .where(eq(purchaseOrders.id, pedidoDaAcme)),
    ).rejects.toThrow();
  });

  it("apagar o pedido leva os itens junto, e nao deixa orfao", async () => {
    await admin.delete(purchaseOrders).where(eq(purchaseOrders.id, pedidoDaAcme));
    expect(await admin.select().from(purchaseOrderItems)).toHaveLength(0);
  });

  describe("o recebido, mantido pelo gatilho", () => {
    it("soma as linhas recebidas e move o pedido para parcial", async () => {
      const recebimento = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);
      await receber(acme, recebimento, pedidoDaAcme, itemDaAcme, "4");

      expect(await recebidoDo(itemDaAcme)).toBe("4.000000");
      expect(await statusDo(pedidoDaAcme)).toBe("partially_received");
    });

    it("fecha o pedido quando a ultima linha completa a quantidade", async () => {
      const primeiro = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);
      await receber(acme, primeiro, pedidoDaAcme, itemDaAcme, "4");
      const segundo = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);
      await receber(acme, segundo, pedidoDaAcme, itemDaAcme, "6");

      expect(await recebidoDo(itemDaAcme)).toBe("10.000000");
      expect(await statusDo(pedidoDaAcme)).toBe("received");
      const [pedido] = await admin
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, pedidoDaAcme));
      expect(pedido!.closedAt).not.toBeNull();
    });

    it("recusa receber MAIS do que foi pedido - pelo banco", async () => {
      // A metade adversaria: nao basta a aplicacao conferir. Este INSERT nao
      // passa por caminho nenhum da aplicacao, e ainda assim precisa falhar -
      // senao um numero que ninguem combinou entra no estoque em silencio.
      const recebimento = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);
      await expect(receber(acme, recebimento, pedidoDaAcme, itemDaAcme, "11")).rejects.toThrow();

      // E em duas remessas que somadas passam, que e o caso que uma conferencia
      // linha a linha deixaria escapar.
      await receber(acme, recebimento, pedidoDaAcme, itemDaAcme, "7");
      const segundo = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);
      await expect(receber(acme, segundo, pedidoDaAcme, itemDaAcme, "4")).rejects.toThrow();
    });

    it("nao ressuscita um pedido CANCELADO", async () => {
      // A remessa que chega depois do cancelamento e caso real. A mercadoria
      // entra no estoque - ela existe -, e o pedido continua cancelado: quem
      // cancelou tomou uma decisao, e um gatilho nao a desfaz.
      await admin
        .update(purchaseOrders)
        .set({ status: "cancelled" })
        .where(eq(purchaseOrders.id, pedidoDaAcme));

      const recebimento = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);
      await receber(acme, recebimento, pedidoDaAcme, itemDaAcme, "10");

      expect(await statusDo(pedidoDaAcme)).toBe("cancelled");
      // E o recebido continua sendo contado: o dado nao se perde.
      expect(await recebidoDo(itemDaAcme)).toBe("10.000000");
    });

    it("a aplicacao NAO consegue escrever received_quantity a mao", async () => {
      // A coluna e derivada, e a prova de que ela e do gatilho e esta: qualquer
      // valor gravado por fora e substituido pelo recalculo do zero na proxima
      // linha que chegar. Sem isso, "quanto ja chegou" teria dois donos.
      await admin
        .update(purchaseOrderItems)
        .set({ receivedQuantity: "9" })
        .where(eq(purchaseOrderItems.id, itemDaAcme));
      expect(await recebidoDo(itemDaAcme)).toBe("9.000000");

      const recebimento = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);
      await receber(acme, recebimento, pedidoDaAcme, itemDaAcme, "2");

      // Se o gatilho somasse o delta, daria 11 - e a constraint teria estourado.
      // Recalculando do zero, o numero inventado some.
      expect(await recebidoDo(itemDaAcme)).toBe("2.000000");
    });

    it("a linha do recebimento e imutavel", async () => {
      const recebimento = await criarRecebimento(acme, pedidoDaAcme, cenarioAcme);
      const linha = await receber(acme, recebimento, pedidoDaAcme, itemDaAcme, "3");

      // A mensagem do gatilho vem na CAUSA: o drizzle embrulha o erro do driver
      // num "Failed query", e conferir so a mensagem de fora aceitaria qualquer
      // falha - uma chave estrangeira, um tipo errado - como se fosse a
      // imutabilidade funcionando.
      await expect(
        admin
          .update(purchaseReceiptItems)
          .set({ quantity: "1" })
          .where(eq(purchaseReceiptItems.id, linha)),
      ).rejects.toThrow();
      expect(
        await motivoDaFalha(
          admin
            .update(purchaseReceiptItems)
            .set({ quantity: "1" })
            .where(eq(purchaseReceiptItems.id, linha)),
        ),
      ).toMatch(/devolucao/);
      expect(
        await motivoDaFalha(
          admin.delete(purchaseReceiptItems).where(eq(purchaseReceiptItems.id, linha)),
        ),
      ).toMatch(/devolucao/);
    });
  });

  /** A mensagem que o PostgreSQL de fato deu, por baixo do embrulho do drizzle. */
  async function motivoDaFalha(promessa: PromiseLike<unknown>): Promise<string> {
    try {
      await promessa;
      return "";
    } catch (erro) {
      const causa = (erro as { cause?: { message?: string } }).cause;
      return causa?.message ?? (erro as Error).message;
    }
  }

  async function statusDo(orderId: string): Promise<string> {
    const [linha] = await admin
      .select({ status: purchaseOrders.status })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, orderId));
    return linha!.status;
  }

  async function recebidoDo(itemId: string): Promise<string> {
    const [linha] = await admin
      .select({ q: purchaseOrderItems.receivedQuantity })
      .from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.id, itemId));
    return linha!.q;
  }

  async function criarPedido(
    companyId: string,
    cenario: Cenario,
    status: string,
  ): Promise<string> {
    const id = uuidv7();
    await admin.insert(purchaseOrders).values({
      id,
      companyId,
      branchId: cenario.filial,
      supplierId: cenario.fornecedor,
      warehouseId: cenario.deposito,
      status,
      itemsTotal: "0",
      discount: "0",
      freight: "0",
      insurance: "0",
      otherCosts: "0",
      total: "0",
      issuedAt: new Date(),
    });
    return id;
  }

  async function criarItem(
    companyId: string,
    orderId: string,
    productId: string,
    quantidade: string,
  ): Promise<string> {
    const id = uuidv7();
    await admin.insert(purchaseOrderItems).values({
      id,
      companyId,
      orderId,
      productId,
      description: "Item",
      unitCode: "UN",
      quantity: quantidade,
      unitPrice: "10",
      discount: "0",
      total: "10",
      receivedQuantity: "0",
    });
    return id;
  }

  async function criarRecebimento(
    companyId: string,
    orderId: string,
    cenario: Cenario,
  ): Promise<string> {
    const id = uuidv7();
    await admin.insert(purchaseReceipts).values({
      id,
      companyId,
      orderId,
      branchId: cenario.filial,
      warehouseId: cenario.deposito,
      // O id inteiro: `uuidv7` compartilha o prefixo temporal entre chamadas
      // proximas, e um recorte curto colide dentro do mesmo caso de teste.
      receiptNumber: `REC-${id}`,
      receivedAt: new Date(),
      freight: "0",
      insurance: "0",
      otherCosts: "0",
      discount: "0",
      itemsTotal: "0",
      total: "0",
    });
    return id;
  }

  async function receber(
    companyId: string,
    receiptId: string,
    orderId: string,
    orderItemId: string,
    quantidade: string,
  ): Promise<string> {
    const id = uuidv7();
    const [item] = await admin
      .select({ productId: purchaseOrderItems.productId })
      .from(purchaseOrderItems)
      .where(
        and(eq(purchaseOrderItems.companyId, companyId), eq(purchaseOrderItems.id, orderItemId)),
      );
    await admin.insert(purchaseReceiptItems).values({
      id,
      companyId,
      receiptId,
      orderId,
      orderItemId,
      productId: item!.productId,
      quantity: quantidade,
      unitCost: "10",
      totalCost: "10",
    });
    return id;
  }

  async function montarEmpresa(companyId: string, nome: string): Promise<Cenario> {
    const [filial] = await admin
      .insert(branches)
      .values({ companyId, code: "001", name: `Matriz ${nome}`, isHeadquarters: true })
      .returning();

    const fornecedor = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${fornecedor}, ${companyId}, ARRAY['supplier']::text[], 'company', ${`Fornecedor ${nome}`})
    `);

    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${companyId}, 'UN', 'Unidade', 0)
    `);
    const produto = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text)
      VALUES (${produto}, ${companyId}, 'SKU-1', ${`Produto ${nome}`}, ${unidade}, 'produto')
    `);

    const deposito = uuidv7();
    await admin.execute(sql`
      INSERT INTO inventory_warehouses (id, company_id, branch_id, code, name, is_active)
      VALUES (${deposito}, ${companyId}, ${filial!.id}, 'DEP', ${`Deposito ${nome}`}, true)
    `);

    return { filial: filial!.id, fornecedor, produto, deposito };
  }
});
