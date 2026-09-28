import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, type Database } from "@nexora/core";
import type {
  BaixaDeEstoque,
  CatalogoParaVenda,
  EstoqueParaVenda,
  FinanceiroDaVenda,
  ProdutoParaVenda,
} from "../application/ports.js";
import { VendasService } from "../application/vendas.service.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * O servico de Vendas, com dublês nas portas e o banco de verdade.
 *
 * Os casos de ponta a ponta da API provam o fluxo com Cadastros e Estoque de
 * verdade. Estes provam o que so se enxerga com a porta sob controle: que a
 * baixa sai UMA vez quando duas conclusoes chegam juntas, e que a porta que
 * falha devolve a reivindicacao - sem isso a retomada, que existe justamente
 * para a baixa recusada, passaria achando que nao ha o que fazer.
 */
describe("servico de vendas", () => {
  let admin: Database;
  let vendas: VendasService;
  let empresa: string;
  let filial: string;
  let cliente: string;
  let produto: string;
  let deposito: string;
  const ator = { companyId: "", userId: uuidv7() };

  /** O que o dublê de Estoque recebeu, e se a proxima baixa deve falhar. */
  let baixas: { referencia: string; itens: readonly BaixaDeEstoque[] }[] = [];
  let devolucoes: string[] = [];
  let baixaFalha = false;

  beforeAll(async () => {
    admin = await bancoAdmin();
    const db = await bancoApp();

    const catalogo: CatalogoParaVenda = {
      async produto(_c, id) {
        return id === produto ? arroz() : null;
      },
      async produtos(_c, ids) {
        return new Map(ids.filter((id) => id === produto).map((id) => [id, arroz()]));
      },
      async cliente(_c, id) {
        return id === cliente ? { id, name: "Padaria Central" } : null;
      },
    };
    const estoque: EstoqueParaVenda = {
      async baixar(_a, referencia, itens) {
        // Um instante de espera: sem ele, a segunda conclusao simultanea
        // chegaria depois de a primeira ja ter terminado tudo.
        await new Promise((r) => setTimeout(r, 30));
        if (baixaFalha) throw new Error("saldo insuficiente");
        baixas.push({ referencia, itens });
      },
      async devolver(_a, referencia) {
        devolucoes.push(referencia);
      },
      async depositoAtivo() {
        return true;
      },
    };
    const financeiro: FinanceiroDaVenda = {
      async emitirTituloDaVenda() {
        return null;
      },
    };
    vendas = new VendasService(db, catalogo, estoque, financeiro);
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    baixas = [];
    devolucoes = [];
    baixaFalha = false;

    const [criada] = await admin
      .insert(companies)
      .values({ legalName: "Acme Ltda", document: "11111111000111" })
      .returning();
    empresa = criada!.id;
    ator.companyId = empresa;

    const [matriz] = await admin
      .insert(branches)
      .values({ companyId: empresa, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    filial = matriz!.id;

    cliente = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${cliente}, ${empresa}, ARRAY['customer']::text[], 'company', 'Padaria Central')
    `);
    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${empresa}, 'UN', 'Unidade', 0)
    `);
    produto = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text)
      VALUES (${produto}, ${empresa}, 'ARR-005', 'Arroz 5kg', ${unidade}, 'arroz')
    `);
    deposito = uuidv7();
    await admin.execute(sql`
      INSERT INTO inventory_warehouses (id, company_id, branch_id, code, name)
      VALUES (${deposito}, ${empresa}, ${filial}, 'CD', 'Central')
    `);
  });

  function arroz(): ProdutoParaVenda {
    return {
      id: produto,
      sku: "ARR-005",
      name: "Arroz 5kg",
      unitCode: "UN",
      casasDaUnidade: 0,
      salePrice: "27.90",
    };
  }

  const orcamento = () =>
    vendas.criar(ator, {
      branchId: filial,
      customerId: cliente,
      warehouseId: deposito,
      items: [
        { productId: produto, quantity: "3" },
        { productId: produto, quantity: "1", unitPrice: "25.00" },
      ],
    });

  async function marcaDeBaixa(id: string): Promise<Date | null> {
    const { rows } = await admin.execute<{ marca: Date | null }>(
      sql`SELECT stock_applied_at AS marca FROM sales_orders WHERE id = ${id}`,
    );
    return rows[0]!.marca;
  }

  it("cria e edita o orçamento, com os itens gravados de uma vez", async () => {
    const venda = await orcamento();
    expect(venda.items).toHaveLength(2);
    expect(venda.total).toBe("108.700000");

    const editada = await vendas.atualizar(ator, venda.id, {
      branchId: filial,
      customerId: cliente,
      warehouseId: deposito,
      items: [{ productId: produto, quantity: "2" }],
    });
    expect(editada.items).toHaveLength(1);
    expect(editada.total).toBe("55.800000");
  });

  it("duas conclusões simultâneas baixam UMA vez", async () => {
    const venda = await orcamento();
    await vendas.mudarEstado(ator, venda.id, "confirmed");

    const resultados = await Promise.allSettled([
      vendas.mudarEstado(ator, venda.id, "fulfilled"),
      vendas.mudarEstado(ator, venda.id, "fulfilled"),
    ]);
    expect(resultados.some((r) => r.status === "fulfilled")).toBe(true);
    expect(baixas).toHaveLength(1);
    expect(await marcaDeBaixa(venda.id)).not.toBeNull();
  });

  it("a baixa recusada devolve a reivindicação, e a retomada baixa", async () => {
    const venda = await orcamento();
    await vendas.mudarEstado(ator, venda.id, "confirmed");

    baixaFalha = true;
    await expect(vendas.mudarEstado(ator, venda.id, "fulfilled")).rejects.toThrow(
      "saldo insuficiente",
    );
    // Sem a devolucao, a venda ficaria marcada como baixada sem ter baixado.
    expect(await marcaDeBaixa(venda.id)).toBeNull();
    expect((await vendas.detalhe(ator, venda.id)).baixaPendente).toBe(true);

    baixaFalha = false;
    await vendas.mudarEstado(ator, venda.id, "fulfilled");
    expect(baixas).toHaveLength(1);
    expect(await marcaDeBaixa(venda.id)).not.toBeNull();
  });

  it("a devolução só devolve o que de fato saiu", async () => {
    const venda = await orcamento();
    await vendas.mudarEstado(ator, venda.id, "confirmed");
    await vendas.mudarEstado(ator, venda.id, "fulfilled");
    await vendas.mudarEstado(ator, venda.id, "returned", "cliente desistiu");
    expect(devolucoes).toEqual([venda.id]);
  });

  it("a venda no balcão nasce concluída e baixa na hora", async () => {
    const venda = await vendas.venderNoBalcao(ator, {
      branchId: filial,
      customerId: cliente,
      warehouseId: deposito,
      items: [{ productId: produto, quantity: "2" }],
    });
    expect(venda.status).toBe("fulfilled");
    expect(venda.items).toHaveLength(1);
    expect(baixas).toHaveLength(1);

    const concluidas = await vendas.concluidas(ator);
    expect(concluidas.map((c) => c.id)).toContain(venda.id);
  });

  describe("as recusas, antes de gravar qualquer coisa", () => {
    it("cliente que não existe nesta empresa", async () => {
      await expect(
        vendas.criar(ator, {
          branchId: filial,
          customerId: uuidv7(),
          items: [{ productId: produto, quantity: "1" }],
        }),
      ).rejects.toThrow(/Cliente não encontrado/);
    });

    it("orçamento sem itens não é proposta", async () => {
      await expect(
        vendas.criar(ator, { branchId: filial, customerId: cliente, items: [] }),
      ).rejects.toThrow(/sem itens/);
    });

    it("produto que não existe nesta empresa", async () => {
      await expect(
        vendas.criar(ator, {
          branchId: filial,
          customerId: cliente,
          items: [{ productId: uuidv7(), quantity: "1" }],
        }),
      ).rejects.toThrow();
    });

    it("transição que a tabela não tem: orçamento não vira venda direto", async () => {
      const venda = await orcamento();
      await expect(vendas.mudarEstado(ator, venda.id, "fulfilled")).rejects.toThrow(
        /não pode ir para/,
      );
      expect(baixas).toHaveLength(0);
    });

    it("concluir sem depósito é recusado antes de mexer no estoque", async () => {
      const venda = await vendas.criar(ator, {
        branchId: filial,
        customerId: cliente,
        items: [{ productId: produto, quantity: "1" }],
      });
      await vendas.mudarEstado(ator, venda.id, "confirmed");
      await expect(vendas.mudarEstado(ator, venda.id, "fulfilled")).rejects.toThrow(
        /Escolha o depósito/,
      );
      expect(baixas).toHaveLength(0);
    });

    it("só o orçamento aceita edição", async () => {
      const venda = await orcamento();
      await vendas.mudarEstado(ator, venda.id, "confirmed");
      await expect(
        vendas.atualizar(ator, venda.id, {
          branchId: filial,
          customerId: cliente,
          items: [{ productId: produto, quantity: "1" }],
        }),
      ).rejects.toThrow();
    });

    it("venda de outra empresa não existe para esta", async () => {
      const venda = await orcamento();
      await expect(
        vendas.detalhe({ companyId: uuidv7(), userId: ator.userId }, venda.id),
      ).rejects.toThrow();
    });
  });

  it("a lista pagina sem repetir nem perder, mesmo com emissões empatadas", async () => {
    const criadas: string[] = [];
    for (let i = 0; i < 7; i += 1) criadas.push((await orcamento()).id);
    await admin.execute(
      sql`UPDATE sales_orders SET issued_at = '2026-09-01T12:00:00Z' WHERE company_id = ${empresa}`,
    );

    const vistos: string[] = [];
    for (let page = 1; page <= 3; page += 1) {
      const pagina = await vendas.listar(ator, { page, pageSize: 3 });
      expect(pagina.total).toBe(7);
      vistos.push(...pagina.items.map((v) => v.id));
    }
    expect(vistos).toHaveLength(7);
    expect(new Set(vistos)).toEqual(new Set(criadas));
  });
});
