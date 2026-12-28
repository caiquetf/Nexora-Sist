import { and, eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, type Database } from "@nexora/core";
import { ComprasService, type Ator } from "../application/compras.service.js";
import {
  EntradaPorNotaService,
  documentoDaNota,
  precoLiquido,
  precosDaNota,
  type EntradaPorNota,
} from "../application/entrada-por-nota.service.js";
import type {
  CatalogoParaCompra,
  EntradaDeEstoque,
  EstoqueParaCompra,
  FinanceiroDaCompra,
  PrecoDaEntrada,
  ProdutoParaCompra,
} from "../application/ports.js";
import { purchaseOrders, purchaseReceipts, purchaseSupplierItems } from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

describe("as contas da nota", () => {
  it("o documento leva a série quando ela existe", () => {
    expect(documentoDaNota(" 1234 ", "1")).toBe("NF 1234/1");
    expect(documentoDaNota("1234", null)).toBe("NF 1234");
    expect(documentoDaNota("1234", " ")).toBe("NF 1234");
  });

  it("o preço de compra é o líquido do desconto do item", () => {
    expect(precoLiquido({ productId: "p", quantity: "4", unitPrice: "10" })).toBe("10");
    expect(precoLiquido({ productId: "p", quantity: "4", unitPrice: "10", discount: "2" })).toBe(
      "9.500000",
    );
    // Desconto maior que o item nunca vira preco negativo.
    expect(precoLiquido({ productId: "p", quantity: "1", unitPrice: "10", discount: "50" })).toBe(
      "0.000000",
    );
  });

  it("o mesmo produto em duas linhas fica com o preço da última", () => {
    const base = {
      branchId: "b",
      supplierId: "s",
      warehouseId: "w",
      invoiceNumber: "1",
      receivedAt: "2026-12-28",
      generatePayable: false,
    };
    const precos = precosDaNota({
      ...base,
      items: [
        { productId: "a", quantity: "1", unitPrice: "3", salePrice: "6" },
        { productId: "a", quantity: "1", unitPrice: "4" },
      ],
    });
    // A venda mudada na primeira linha nao se perde porque a segunda nao mudou.
    expect(precos).toEqual([{ productId: "a", purchasePrice: "4", salePrice: "6" }]);
  });
});

/**
 * A entrada por nota contra o banco de verdade, com o papel restrito, e os
 * outros modulos em dublê - como no teste do fluxo de compra.
 */
describe("a entrada por nota", () => {
  let admin: Database;
  let db: Database;
  let notas: EntradaPorNotaService;
  let estoque: EstoqueDublê;
  let financeiro: FinanceiroDublê;
  let precos: PrecoDaEntrada[][];
  let recusarPrecos: boolean;
  let ator: Ator;
  let filial: string;
  let fornecedor: string;
  let deposito: string;
  let produtoA: string;
  let produtoB: string;

  class EstoqueDublê implements EstoqueParaCompra {
    lancamentos: { referenciaId: string; itens: readonly EntradaDeEstoque[] }[] = [];
    async entrar(
      _ator: { companyId: string; userId: string },
      referenciaId: string,
      itens: readonly EntradaDeEstoque[],
    ): Promise<void> {
      this.lancamentos.push({ referenciaId, itens });
    }
    async depositoAtivo(): Promise<boolean> {
      return true;
    }
  }

  class FinanceiroDublê implements FinanceiroDaCompra {
    emitidos: { total: string; paymentTerms: string | null }[] = [];
    async emitirTitulosDaCompra(
      _ator: { companyId: string; userId: string },
      r: { total: string; paymentTerms: string | null },
    ): Promise<readonly string[]> {
      this.emitidos.push({ total: r.total, paymentTerms: r.paymentTerms });
      return [uuidv7()];
    }
  }

  const catalogo: CatalogoParaCompra = {
    async produto(companyId, productId) {
      return (await catalogo.produtos(companyId, [productId])).get(productId) ?? null;
    },
    async produtos(_companyId, ids) {
      const mapa = new Map<string, ProdutoParaCompra>();
      for (const id of ids) {
        if (id !== produtoA && id !== produtoB) continue;
        mapa.set(id, {
          id,
          sku: id === produtoA ? "SKU-A" : "SKU-B",
          name: id === produtoA ? "Erva Alecrim" : "Vela Sete Dias",
          unitCode: "UNT",
          casasDaUnidade: 0,
          costPrice: "1",
        });
      }
      return mapa;
    },
    async fornecedor(_companyId, partnerId) {
      return partnerId === fornecedor ? { id: fornecedor, name: "Ervas Pedro" } : null;
    },
    async fornecedores(_companyId, ids) {
      return new Map(ids.filter((id) => id === fornecedor).map((id) => [id, "Ervas Pedro"]));
    },
    async atualizarPrecosDaEntrada(_ator, itens) {
      if (recusarPrecos) throw new Error("cadastro fora do ar");
      precos.push([...itens]);
    },
  };

  const nota = (extra: Partial<EntradaPorNota> = {}): EntradaPorNota => ({
    branchId: filial,
    supplierId: fornecedor,
    warehouseId: deposito,
    invoiceNumber: "4521",
    invoiceSeries: "1",
    receivedAt: "2026-12-26",
    generatePayable: false,
    items: [
      {
        productId: produtoA,
        quantity: "10",
        unitPrice: "3",
        supplierCode: "ALE-01",
        salePrice: "6",
      },
      { productId: produtoB, quantity: "2", unitPrice: "12.5" },
    ],
    ...extra,
  });

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    estoque = new EstoqueDublê();
    financeiro = new FinanceiroDublê();
    precos = [];
    recusarPrecos = false;
    notas = new EntradaPorNotaService(
      db,
      new ComprasService(db, catalogo, estoque, financeiro),
      catalogo,
    );

    const [empresa] = await admin
      .insert(companies)
      .values({ legalName: "Nova Luz", document: "11111111000111" })
      .returning();
    ator = { companyId: empresa!.id, userId: uuidv7() };
    const [criada] = await admin
      .insert(branches)
      .values({ companyId: empresa!.id, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    filial = criada!.id;
    fornecedor = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${fornecedor}, ${empresa!.id}, ARRAY['supplier']::text[], 'company', 'Ervas Pedro')
    `);
    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${empresa!.id}, 'UNT', 'Unidade', 0)
    `);
    produtoA = uuidv7();
    produtoB = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text)
      VALUES (${produtoA}, ${empresa!.id}, 'SKU-A', 'Erva Alecrim', ${unidade}, 'a'),
             (${produtoB}, ${empresa!.id}, 'SKU-B', 'Vela Sete Dias', ${unidade}, 'b')
    `);
    deposito = uuidv7();
    await admin.execute(sql`
      INSERT INTO inventory_warehouses (id, company_id, branch_id, code, name, is_active)
      VALUES (${deposito}, ${empresa!.id}, ${filial}, 'DEP', 'Deposito', true)
    `);
  });

  it("lança de uma vez: a compra nasce recebida e a mercadoria entra", async () => {
    const { compra, avisos } = await notas.lancar(ator, nota({ freight: "5" }));
    expect(avisos).toEqual([]);
    expect(compra.status).toBe("received");
    expect(compra.orderNumber).toMatch(/^PC/);
    expect(compra.recebimentos).toHaveLength(1);
    expect(compra.recebimentos[0]!.supplierDocument).toBe("NF 4521/1");
    expect(estoque.lancamentos).toHaveLength(1);
    const quantidades = estoque.lancamentos[0]!.itens.map((i) => [i.productId, Number(i.quantity)]);
    expect(quantidades).toEqual(
      expect.arrayContaining([
        [produtoA, 10],
        [produtoB, 2],
      ]),
    );
    // O frete entra no custo do estoque, rateado; o preco de compra do
    // cadastro e o da nota.
    expect(precos).toEqual([
      [
        { productId: produtoA, purchasePrice: "3", salePrice: "6" },
        { productId: produtoB, purchasePrice: "12.5", salePrice: null },
      ],
    ]);
  });

  it("sem a caixinha do contas a pagar, não emite título; com ela, emite com o prazo", async () => {
    await notas.lancar(ator, nota({ paymentTerms: "30/60" }));
    expect(financeiro.emitidos).toEqual([]);

    await notas.lancar(
      ator,
      nota({ invoiceNumber: "4522", generatePayable: true, paymentTerms: "30/60" }),
    );
    expect(financeiro.emitidos).toEqual([{ total: "55.000000", paymentTerms: "30/60" }]);
  });

  it("a mesma nota do mesmo fornecedor é recusada, e nada entra duas vezes", async () => {
    await notas.lancar(ator, nota());
    await expect(notas.lancar(ator, nota())).rejects.toThrow(
      /NF 4521\/1 deste fornecedor já foi lançada/,
    );
    expect(estoque.lancamentos).toHaveLength(1);
  });

  it("a mesma chave de acesso é recusada, mesmo com outro número digitado", async () => {
    const chave = "35261228877451000120550010000045211000045210";
    await notas.lancar(ator, nota({ invoiceKey: chave }));
    await expect(
      notas.lancar(ator, nota({ invoiceNumber: "9999", invoiceKey: chave })),
    ).rejects.toThrow(/já foi lançada/);
    expect(estoque.lancamentos).toHaveLength(1);
  });

  it("o banco recusa a chave repetida mesmo por fora da conferência", async () => {
    // A metade adversaria: grava direto, por um caminho que nao passa pelo
    // servico. Sem o indice unico da 0003, a segunda entrada passaria.
    const chave = "35261228877451000120550010000045211000045210";
    await notas.lancar(ator, nota({ invoiceKey: chave }));
    const [r] = await admin.select().from(purchaseReceipts).limit(1);
    await expect(
      admin.execute(sql`
        INSERT INTO purchase_receipts (id, company_id, order_id, branch_id, warehouse_id, receipt_number, invoice_key)
        VALUES (${uuidv7()}, ${ator.companyId}, ${r!.orderId}, ${filial}, ${deposito}, 'REC-X', ${chave})
      `),
    ).rejects.toMatchObject({ cause: { constraint: "uq_purchase_receipt_chave" } });
  });

  it("uma nota recusada no recebimento deixa a compra cancelada, e não pela metade", async () => {
    await expect(notas.lancar(ator, nota({ receivedAt: "2026-02-30" }))).rejects.toThrow();
    const compras = await admin
      .select({ status: purchaseOrders.status })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.companyId, ator.companyId));
    expect(compras.map((c) => c.status)).toEqual(["cancelled"]);
    expect(estoque.lancamentos).toEqual([]);
    // Cancelada, a mesma nota pode ser lancada de novo, ja com a data certa.
    const { compra } = await notas.lancar(ator, nota());
    expect(compra.status).toBe("received");
  });

  it("guarda o código do fornecedor e o devolve na próxima nota", async () => {
    await notas.lancar(ator, nota());
    expect(await notas.produtosDosCodigos(ator, fornecedor, ["ALE-01", "NAO-EXISTE"])).toEqual({
      "ALE-01": produtoA,
    });
    // Religado a outro produto, vale o novo.
    await notas.lancar(
      ator,
      nota({
        invoiceNumber: "4600",
        items: [{ productId: produtoB, quantity: "1", unitPrice: "1", supplierCode: "ALE-01" }],
      }),
    );
    expect(await notas.produtosDosCodigos(ator, fornecedor, ["ALE-01"])).toEqual({
      "ALE-01": produtoB,
    });
    const linhas = await admin
      .select()
      .from(purchaseSupplierItems)
      .where(and(eq(purchaseSupplierItems.companyId, ator.companyId)));
    expect(linhas).toHaveLength(1);
  });

  it("preço que não atualiza vira aviso, e não erro: a mercadoria já entrou", async () => {
    recusarPrecos = true;
    const { compra, avisos } = await notas.lancar(ator, nota());
    expect(compra.status).toBe("received");
    expect(avisos.join(" ")).toMatch(/preços dos produtos não foram atualizados/);
  });
});
