import { and, eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, settings, withTenantTransaction, type Database } from "@nexora/core";
import { EsperaService } from "../application/espera.service.js";
import { ContaService } from "../application/conta.service.js";
import { CaixaService, type Ator } from "../application/caixa.service.js";
import { PreferenciasDoBalcaoService } from "../application/preferencias.service.js";
import type {
  OrcamentoParaOBalcao,
  CatalogoDoBalcao,
  EstoqueDoBalcao,
  FinanceiroDoBalcao,
  ItemDoCupom,
  ProdutoNoBalcao,
  VendaDoBalcao,
  VendasDoBalcao,
} from "../application/ports.js";
import { payments, sessions, terminals } from "../schema/pos.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo, urlDoApp } from "./support.js";
import { createDatabase, createPool } from "@nexora/core";

/**
 * O turno de caixa, do fundo de troco ao fechamento.
 *
 * Dublês no lugar de Cadastros, Vendas e Financeiro: a regra que se quer
 * exercitar e DESTE modulo - a ordem dos passos e a conta do fechamento -, e um
 * teste que subisse os quatro modulos provaria as quatro coisas juntas e nao
 * diria qual delas quebrou quando quebrasse.
 *
 * O banco, porem, e real e com o papel restrito: o indice unico parcial que
 * impede duas sessoes abertas e os gatilhos que recusam movimento em caixa
 * fechado sao metade da regra, e um dublê de banco esconderia exatamente a
 * metade que mais importa.
 */
describe("o turno de caixa", () => {
  let admin: Database;
  let db: Database;
  let servico: CaixaService;
  let conta: ContaService;
  /** Um cliente identificado (nao o consumidor padrao), para credito e crediario. */
  let maria: string;
  let vendas: VendasDublê;
  let financeiro: FinanceiroDublê;
  let ator: Ator;
  let filial: string;
  let deposito: string;
  let terminal: string;
  let cliente: string;

  /** O produto do balcao, indexado pelo codigo que o leitor entrega. */
  const CATALOGO = new Map<string, ProdutoNoBalcao>();

  const catalogo: CatalogoDoBalcao = {
    async porCodigo(_companyId, codigo) {
      return CATALOGO.get(codigo.trim().toUpperCase()) ?? null;
    },
    async cliente(_companyId, partnerId) {
      if (partnerId === cliente) return { id: cliente, name: "Consumidor" };
      if (partnerId === maria) return { id: maria, name: "Maria" };
      return null;
    },
  };

  /** O que voltou ao estoque pelas trocas, para o teste conferir. */
  let devolvidos: { exchangeId: string; productId: string; quantity: string }[] = [];
  let estoqueFora = false;
  const estoque: EstoqueDoBalcao = {
    async depositoAtivo(_companyId, warehouseId) {
      return warehouseId === deposito;
    },
    async devolver(_ator, devolucao) {
      if (estoqueFora) throw new Error("estoque fora do ar");
      for (const i of devolucao.itens) {
        devolvidos.push({ exchangeId: devolucao.exchangeId, ...i });
      }
    },
  };

  /** Registra o que recebeu, para o teste perguntar se a venda chegou a existir. */
  class VendasDublê implements VendasDoBalcao {
    vendidas: { id: string; numero: string; total: string; items: readonly ItemDoCupom[] }[] = [];
    /** Liga para simular a recusa da venda - o caso em que nada vai para a gaveta. */
    recusar = false;

    async venderNoBalcao(
      atorDaVenda: { companyId: string; userId: string },
      venda: { readonly discount?: string | null; readonly items: readonly ItemDoCupom[] },
    ): Promise<VendaDoBalcao> {
      if (this.recusar) throw new Error("estoque insuficiente");
      const total = this.totalDe(venda);
      const registro = {
        id: uuidv7(),
        numero: `PED-${this.vendidas.length + 1}`,
        total,
        items: venda.items,
      };

      // O documento de verdade em `sales_orders`, e nao so um id devolvido:
      // `pos_payments.sale_id` tem chave composta para
      // `sales_orders (company_id, id)`, e um dublê que devolvesse id inventado
      // faria o teste passar por cima da chave que existe justamente para
      // impedir um pagamento apontar para venda de outra empresa.
      await admin.execute(sql`
        INSERT INTO sales_orders
          (id, company_id, branch_id, order_number, customer_id, salesperson_id, status,
           warehouse_id, items_total, total, issued_at, fulfilled_at)
        VALUES
          (${registro.id}, ${atorDaVenda.companyId}, ${filial}, ${registro.numero}, ${cliente},
           ${atorDaVenda.userId}, 'fulfilled', ${deposito}, ${total}, ${total}, now(), now())
      `);

      this.vendidas.push(registro);
      return {
        id: registro.id,
        numero: registro.numero,
        total: registro.total,
        descontoDePagamento: "0",
        premio: "0",
      };
    }

    async simularBalcao(
      _ator: { companyId: string; userId: string },
      venda: { readonly discount?: string | null; readonly items: readonly ItemDoCupom[] },
    ) {
      return { total: this.totalDe(venda), descontoDePagamento: "0", premio: "0" };
    }

    /**
     * O total sai dos precos do CATALOGO, como no modulo de Vendas: um total
     * que viesse do cupom faria o teste concordar com o proprio erro.
     */
    private totalDe(venda: {
      readonly discount?: string | null;
      readonly items: readonly ItemDoCupom[];
    }): string {
      const bruto = venda.items.reduce((soma, item) => {
        const preco = Number(item.unitPrice ?? "0");
        return soma + preco * Number(item.quantity) - Number(item.discount ?? "0");
      }, 0);
      return (bruto - Number(venda.discount ?? "0")).toFixed(2);
    }

    async detalhe(_ator: { companyId: string; userId: string }, saleId: string) {
      const venda = this.vendidas.find((v) => v.id === saleId);
      if (!venda) return null;
      return {
        numero: venda.numero,
        total: venda.total,
        items: venda.items.map((i) => ({
          description: "Item",
          unitCode: "UN",
          quantity: i.quantity,
          unitPrice: i.unitPrice ?? "0",
          total: venda.total,
        })),
      };
    }

    async resumos(_ator: { companyId: string; userId: string }, saleIds: readonly string[]) {
      const mapa = new Map<
        string,
        { numero: string; total: string; cliente: string; status: string }
      >();
      for (const id of saleIds) {
        const venda = this.vendidas.find((v) => v.id === id);
        if (venda) {
          mapa.set(id, {
            numero: venda.numero,
            total: venda.total,
            cliente: "Consumidor",
            status: "fulfilled",
          });
        }
      }
      return mapa;
    }

    /** Os orcamentos que o dublê conhece, por id. */
    orcamentos = new Map<string, OrcamentoParaOBalcao>();
    encerrados: { id: string; numero: string }[] = [];
    falharAoEncerrar = false;

    async orcamentosAbertos() {
      const itens = [...this.orcamentos.values()]
        .filter((o) => o.status === "quote")
        .map((o) => ({
          id: o.id,
          numero: o.numero,
          cliente: o.cliente,
          total: "0",
          emitidoEm: new Date(),
        }));
      return { itens, total: itens.length };
    }

    async orcamento(_ator: { companyId: string; userId: string }, id: string) {
      return this.orcamentos.get(id) ?? null;
    }

    async encerrarOrcamento(
      _ator: { companyId: string; userId: string },
      id: string,
      numero: string,
    ) {
      if (this.falharAoEncerrar) throw new Error("vendas fora do ar");
      this.encerrados.push({ id, numero });
      const o = this.orcamentos.get(id);
      if (o) this.orcamentos.set(id, { ...o, status: "cancelled" });
    }
  }

  class FinanceiroDublê implements FinanceiroDoBalcao {
    baixados: { saleId: string; valorPago: string }[] = [];
    /** Liga para simular Financeiro indisponivel: a venda NAO pode cair por isso. */
    explodir = false;

    async baixarVendaDoBalcao(
      _ator: { companyId: string; userId: string },
      venda: { saleId: string; valorPago: string; pagoEm: string },
    ): Promise<boolean> {
      if (this.explodir) throw new Error("financeiro fora do ar");
      this.baixados.push({ saleId: venda.saleId, valorPago: venda.valorPago });
      return true;
    }
  }

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    vendas = new VendasDublê();
    financeiro = new FinanceiroDublê();
    devolvidos = [];
    estoqueFora = false;
    const preferencias = new PreferenciasDoBalcaoService(db);
    conta = new ContaService(db, catalogo, estoque, preferencias);
    servico = new CaixaService(db, catalogo, estoque, vendas, financeiro, preferencias, conta);

    const [empresa] = await admin
      .insert(companies)
      .values({ legalName: "Acme Ltda", document: "11111111000111" })
      .returning();
    ator = { companyId: empresa!.id, userId: uuidv7() };

    const [criada] = await admin
      .insert(branches)
      .values({ companyId: empresa!.id, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    filial = criada!.id;

    // Cenario dos OUTROS modulos em SQL cru, e nao pelos schemas deles: modulo
    // nao importa modulo, e o teste de arquitetura confere isso tambem nos
    // arquivos de teste. As chaves compostas sao reais - `pos_terminals`
    // referencia `inventory_warehouses (company_id, id)`, e `pos_payments`
    // referencia `sales_orders (company_id, id)` -, entao um id inventado seria
    // recusado pelo banco. Que e exatamente o que se quer que ele faca.
    deposito = uuidv7();
    await admin.execute(sql`
      INSERT INTO inventory_warehouses (id, company_id, branch_id, code, name, is_active)
      VALUES (${deposito}, ${empresa!.id}, ${criada!.id}, 'DEP1', 'Depósito do balcão', true)
    `);

    cliente = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${cliente}, ${empresa!.id}, ARRAY['customer']::text[], 'individual', 'Consumidor')
    `);

    const { id } = await servico.criarTerminal(ator, {
      branchId: filial,
      code: "CX1",
      name: "Caixa 1",
      warehouseId: deposito,
    });
    terminal = id;

    await servico.definirPreferencias(ator, cliente);

    maria = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${maria}, ${empresa!.id}, ARRAY['customer']::text[], 'individual', 'Maria')
    `);

    CATALOGO.clear();
    CATALOGO.set("7891000100103", {
      id: uuidv7(),
      sku: "AGUA-500",
      name: "Água 500ml",
      unitCode: "UN",
      casasDaUnidade: 0,
      salePrice: "3.50",
    });
    CATALOGO.set("KG-BANANA", {
      id: uuidv7(),
      sku: "KG-BANANA",
      name: "Banana",
      unitCode: "KG",
      casasDaUnidade: 3,
      salePrice: "6.00",
    });
    // As trocas gravam o produto com chave estrangeira real para o cadastro:
    // os dois que o teste devolve existem em `registry_products`.
    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${empresa!.id}, 'UNT', 'Unidade', 0)
    `);
    for (const p of [CATALOGO.get("7891000100103")!, CATALOGO.get("KG-BANANA")!]) {
      await admin.execute(sql`
        INSERT INTO registry_products (id, company_id, sku, name, unit_id, sale_price)
        VALUES (${p.id}, ${empresa!.id}, ${p.sku}, ${p.name}, ${unidade}, ${p.salePrice})
      `);
    }
    CATALOGO.set("SEM-PRECO", {
      id: uuidv7(),
      sku: "SEM-PRECO",
      name: "Produto sem preço",
      unitCode: "UN",
      casasDaUnidade: 0,
      salePrice: null,
    });
  });

  // ---------------------------------------------------------------------------
  // Abertura
  // ---------------------------------------------------------------------------

  it("abre o turno com o fundo de troco contado", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "150.00" });

    expect(sessao.status).toBe("open");
    expect(sessao.number).toBe("CX000001");
    expect(sessao.openingAmount).toBe("150.000000");
    // Aberta: o esperado ja e a conta, e o contado ainda nao existe.
    expect(sessao.conferencia.esperado).toBe("150.000000");
    expect(sessao.conferencia.contado).toBeNull();
    // `null`, e nao zero: zero significaria "bateu", e nada foi contado ainda.
    expect(sessao.conferencia.diferenca).toBeNull();
  });

  it("recusa a segunda abertura no mesmo terminal, com a mensagem que diz o que fazer", async () => {
    await servico.abrir(ator, { terminalId: terminal, openingAmount: "100" });

    await expect(
      servico.abrir(ator, { terminalId: terminal, openingAmount: "100" }),
    ).rejects.toThrow(/já tem um caixa aberto/i);

    const abertas = await admin
      .select()
      .from(sessions)
      .where(and(eq(sessions.companyId, ator.companyId), eq(sessions.status, "open")));
    expect(abertas).toHaveLength(1);
  });

  it("dois cliques simultâneos abrem UM caixa só", async () => {
    // Conexoes SEPARADAS de proposito: duas transacoes na mesma conexao apenas
    // se enfileiram, e o que precisa ser exercitado e o indice unico parcial
    // entre conexoes diferentes - que e o que acontece quando o operador clica
    // duas vezes, ou quando dois terminais compartilham o mesmo login.
    //
    // Sem o indice, as duas leituras de "nao ha sessao aberta" passariam e o
    // terminal ficaria com duas gavetas - nenhuma das quais fecharia.
    const pools = [createPool(urlDoApp(), 2), createPool(urlDoApp(), 2)];
    try {
      const servicos = pools.map(
        (pool) =>
          new CaixaService(
            createDatabase(pool),
            catalogo,
            estoque,
            vendas,
            financeiro,
            new PreferenciasDoBalcaoService(createDatabase(pool)),
          ),
      );

      const resultados = await Promise.allSettled(
        servicos.map((s) => s.abrir(ator, { terminalId: terminal, openingAmount: "100" })),
      );
      expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(resultados.filter((r) => r.status === "rejected")).toHaveLength(1);

      const abertas = await admin
        .select()
        .from(sessions)
        .where(and(eq(sessions.companyId, ator.companyId), eq(sessions.status, "open")));
      expect(abertas).toHaveLength(1);
    } finally {
      await Promise.all(pools.map((p) => p.end()));
    }
  });

  it("aceita abrir de novo depois de fechar", async () => {
    const primeira = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100" });
    await servico.fechar(ator, primeira.id, { countedAmount: "100" });

    const segunda = await servico.abrir(ator, { terminalId: terminal, openingAmount: "200" });
    expect(segunda.id).not.toBe(primeira.id);
    expect(segunda.status).toBe("open");
  });

  // ---------------------------------------------------------------------------
  // Venda
  // ---------------------------------------------------------------------------

  it("vende no balcão, devolve o troco e leva o dinheiro para a gaveta", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50.00" });

    const cupom = await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "2" }],
      payments: [{ method: "cash", amount: "10.00" }],
    });

    // 2 x 3,50 = 7,00; pagou 10,00; troco 3,00.
    expect(cupom.total).toBe("7.00");
    expect(cupom.troco).toBe("3.000000");
    expect(vendas.vendidas).toHaveLength(1);

    const detalhe = await servico.detalhe(ator, sessao.id);
    expect(detalhe.conferencia.vendasEmEspecie).toBe("10.000000");
    expect(detalhe.conferencia.trocos).toBe("3.000000");
    // 50 + 10 - 3 = 57: o que efetivamente ficou na gaveta.
    expect(detalhe.conferencia.esperado).toBe("57.000000");
  });

  it("o pagamento eletrônico não entra na gaveta", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50.00" });

    await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "2" }],
      payments: [{ method: "debit", amount: "7.00", authorization: "AUT-9" }],
    });

    const detalhe = await servico.detalhe(ator, sessao.id);
    expect(detalhe.conferencia.vendasEletronicas).toBe("7.000000");
    expect(detalhe.conferencia.vendasEmEspecie).toBe("0.000000");
    // A gaveta nao mudou: contar as vendas eletronicas faria toda sessao fechar
    // com sobra do valor exato delas.
    expect(detalhe.conferencia.esperado).toBe("50.000000");
  });

  it("no pagamento misto, o troco sai de uma linha só", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50.00" });

    // 2 x 3,50 = 7,00: 4,00 no cartao e 5,00 em dinheiro; troco de 2,00.
    const cupom = await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "2" }],
      payments: [
        { method: "credit", amount: "4.00" },
        { method: "cash", amount: "5.00" },
      ],
    });
    expect(cupom.troco).toBe("2.000000");

    const linhas = await admin
      .select()
      .from(payments)
      .where(eq(payments.sessionId, sessao.id))
      .orderBy(payments.method);
    const comTroco = linhas.filter((l) => Number(l.changeAmount) > 0);
    // Reparti-lo entre as linhas faria a soma bater e a leitura de cada
    // pagamento mentir sobre quanto voltou ao cliente.
    expect(comTroco).toHaveLength(1);
    expect(comTroco[0]!.method).toBe("cash");
    expect(comTroco[0]!.changeAmount).toBe("2.000000");
  });

  it("recusa o cupom que o pagamento não cobre ANTES de a venda existir", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50.00" });

    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "2" }],
        payments: [{ method: "cash", amount: "5.00" }],
      }),
    ).rejects.toThrow(/faltam 2\.000000\. Nada foi registrado/);

    // Antes, a venda nascia e ficava sem pagamento - uma pendencia visivel, mas
    // uma pendencia. Com o desconto de pagamento o total do balcao passou a
    // depender do teto de cada produto, e a conferencia foi para ANTES: o
    // total vem da simulacao em Vendas, e nada e gravado se nao fecha.
    expect(vendas.vendidas).toHaveLength(0);
    const linhas = await admin.select().from(payments).where(eq(payments.sessionId, sessao.id));
    expect(linhas).toHaveLength(0);
  });

  it("recusa cartão acima do total, e a recusa é legível", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50.00" });

    // Cartao e pix nao devolvem troco: aceitar 50 no cartao numa venda de 3,50
    // produziria uma sangria silenciosa que nao aparece em movimento nenhum.
    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "credit", amount: "50.00" }],
      }),
    ).rejects.toThrow(/não devolvem troco/);

    // 400 com a frase, e nao 500: o `RangeError` do dominio nao chega cru a
    // borda HTTP. E nada foi gravado: a conferencia vem antes da venda.
    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "credit", amount: "50.00" }],
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(vendas.vendidas).toHaveLength(0);

    const linhas = await admin.select().from(payments).where(eq(payments.sessionId, sessao.id));
    expect(linhas).toHaveLength(0);
  });

  it("a venda recusada não põe nada na gaveta", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50.00" });
    vendas.recusar = true;

    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "cash", amount: "3.50" }],
      }),
    ).rejects.toThrow(/estoque insuficiente/);

    const linhas = await admin.select().from(payments).where(eq(payments.sessionId, sessao.id));
    expect(linhas).toHaveLength(0);
    const detalhe = await servico.detalhe(ator, sessao.id);
    expect(detalhe.conferencia.esperado).toBe("50.000000");
  });

  it("o Financeiro fora do ar não derruba a venda", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50.00" });
    financeiro.explodir = true;

    // A mercadoria ja saiu com o cliente e o dinheiro ja esta na gaveta:
    // recusar aqui deixaria o balcao parado por causa de um titulo.
    const cupom = await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "1" }],
      payments: [{ method: "cash", amount: "3.50" }],
    });
    expect(cupom.total).toBe("3.50");

    const detalhe = await servico.detalhe(ator, sessao.id);
    expect(detalhe.conferencia.esperado).toBe("53.500000");
  });

  it("recusa o código que não existe, sem criar venda", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50" });

    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "NAO-EXISTE", quantity: "1" }],
        payments: [{ method: "cash", amount: "10" }],
      }),
    ).rejects.toThrow(/Nenhum produto com o código "NAO-EXISTE"/);
    expect(vendas.vendidas).toHaveLength(0);
  });

  it("recusa fração numa unidade que não aceita, ANTES de a venda existir", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50" });

    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1.5" }],
        payments: [{ method: "cash", amount: "10" }],
      }),
    ).rejects.toThrow(/não aceita fração/);
    // O Estoque tambem recusaria, mas ai a venda ja existiria e o balcao
    // ficaria com um documento sem baixa.
    expect(vendas.vendidas).toHaveLength(0);
  });

  it("aceita fração na unidade que tem casas decimais", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50" });

    const cupom = await servico.vender(ator, sessao.id, {
      items: [{ codigo: "KG-BANANA", quantity: "1.250" }],
      payments: [{ method: "cash", amount: "10.00" }],
    });
    expect(cupom.total).toBe("7.50");
  });

  it("recusa vender produto sem preço", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50" });

    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "SEM-PRECO", quantity: "1" }],
        payments: [{ method: "cash", amount: "10" }],
      }),
    ).rejects.toThrow(/não tem preço de venda/);
    expect(vendas.vendidas).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------
  // Consumidor padrao
  // ---------------------------------------------------------------------------

  it("sem consumidor padrão configurado, a venda exige o cliente", async () => {
    await servico.definirPreferencias(ator, null);
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50" });

    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "cash", amount: "10" }],
      }),
    ).rejects.toThrow(/não configurou um consumidor padrão/);
  });

  it("com o consumidor padrão apagado do cadastro, diz o que consertar", async () => {
    // Simula o parceiro removido depois de configurado: o dublê so reconhece o
    // id atual, e a preferencia continua apontando para o antigo.
    const antigo = cliente;
    cliente = uuidv7();
    await admin
      .update(settings)
      .set({ value: antigo })
      .where(eq(settings.companyId, ator.companyId));

    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50" });
    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "cash", amount: "10" }],
      }),
    ).rejects.toThrow(/não é mais um cliente ativo/);
  });

  it("recusa configurar como consumidor padrão quem não é cliente", async () => {
    await expect(servico.definirPreferencias(ator, uuidv7())).rejects.toThrow(
      /não é um cliente ativo/,
    );
  });

  // ---------------------------------------------------------------------------
  // Sangria e suprimento
  // ---------------------------------------------------------------------------

  it("suprimento soma e sangria subtrai", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });

    await servico.movimentar(ator, sessao.id, {
      kind: "supply",
      amount: "50.00",
      reason: "Reforço de troco",
    });
    const depois = await servico.movimentar(ator, sessao.id, {
      kind: "withdrawal",
      amount: "30.00",
      reason: "Envio ao cofre",
    });

    expect(depois.conferencia.suprimentos).toBe("50.000000");
    expect(depois.conferencia.sangrias).toBe("30.000000");
    expect(depois.conferencia.esperado).toBe("120.000000");
  });

  it("recusa a sangria maior do que há na gaveta", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "40.00" });

    await expect(
      servico.movimentar(ator, sessao.id, {
        kind: "withdrawal",
        amount: "100.00",
        reason: "Envio ao cofre",
      }),
    ).rejects.toThrow(/A gaveta tem 40\.000000/);
  });

  it("recusa movimento de valor zero", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "40.00" });

    await expect(
      servico.movimentar(ator, sessao.id, { kind: "supply", amount: "0", reason: "nada" }),
    ).rejects.toThrow(/maior que zero/);
  });

  it("recusa sangria sem motivo", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "40.00" });

    await expect(
      servico.movimentar(ator, sessao.id, { kind: "withdrawal", amount: "10", reason: "   " }),
    ).rejects.toThrow(/Informe o motivo/);
  });

  // ---------------------------------------------------------------------------
  // Terminais: correcao
  // ---------------------------------------------------------------------------

  it("corrige o terminal salvo SEM depósito, que sem isso nunca mais venderia", async () => {
    const [semDeposito] = await admin
      .insert(terminals)
      .values({
        companyId: ator.companyId,
        branchId: filial,
        code: "CX7",
        name: "Caixa 7",
        warehouseId: null,
      })
      .returning();

    await servico.atualizarTerminal(ator, semDeposito!.id, { warehouseId: deposito });

    const lista = await servico.listarTerminais(ator);
    expect(lista.find((t) => t.id === semDeposito!.id)?.warehouseId).toBe(deposito);
  });

  it("recusa apontar o terminal para depósito que não existe", async () => {
    await expect(
      servico.atualizarTerminal(ator, terminal, { warehouseId: uuidv7() }),
    ).rejects.toThrow(/Depósito não encontrado/);
  });

  it("desativar o terminal NÃO fecha o caixa aberto nele", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "10" });
    await servico.atualizarTerminal(ator, terminal, { isActive: false });

    // Um turno com dinheiro na gaveta precisa ser conferido e assinado, e
    // desativar o terminal por engano nao pode apagar essa conferencia.
    const aberta = await servico.detalhe(ator, sessao.id);
    expect(aberta.status).toBe("open");
  });

  // ---------------------------------------------------------------------------
  // Fechamento
  // ---------------------------------------------------------------------------

  it("a diferença acima da tolerância EXIGE justificativa", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });

    // Tolerancia padrao e zero: qualquer diferenca pede explicacao.
    await expect(servico.fechar(ator, sessao.id, { countedAmount: "95.00" })).rejects.toThrow(
      /Explique a diferença/,
    );

    // A sessao continua ABERTA: recusar o fechamento nao pode deixar o turno
    // num estado intermediario.
    expect((await servico.detalhe(ator, sessao.id)).status).toBe("open");

    const fechada = await servico.fechar(ator, sessao.id, {
      countedAmount: "95.00",
      differenceReason: "Faltou nota de 5 no fundo de troco",
    });
    expect(fechada.conferencia.diferenca).toBe("-5.000000");
  });

  it("dentro da tolerância configurada, fecha sem justificativa", async () => {
    await servico.definirPreferencias(ator, cliente, "10.00");
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });

    // 5 de falta, tolerancia 10: fecha. A tolerancia e da empresa, e nao do
    // produto - uma padaria e uma concessionaria nao tem a mesma nocao de
    // "diferenca relevante".
    const fechada = await servico.fechar(ator, sessao.id, { countedAmount: "95.00" });
    expect(fechada.status).toBe("closed");
    expect(fechada.conferencia.diferenca).toBe("-5.000000");
  });

  it("tolerância gravada à mão com lixo NÃO libera qualquer diferença", async () => {
    // `Number.parseFloat("sete")` e `NaN`, e `NaN` em comparacao e sempre
    // falso: sem a validacao de formato, o lixo passaria a valer como
    // "tolerancia infinita", em silencio (CLAUDE.md).
    await admin.insert(settings).values({
      companyId: ator.companyId,
      key: "pos.difference_tolerance",
      value: "sete",
    });

    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });
    await expect(servico.fechar(ator, sessao.id, { countedAmount: "95.00" })).rejects.toThrow(
      /Explique a diferença/,
    );
  });

  it("caixa que bate fecha sem justificativa, com qualquer tolerância", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });
    const fechada = await servico.fechar(ator, sessao.id, { countedAmount: "100.00" });
    expect(fechada.conferencia.diferenca).toBe("0.000000");
  });

  it("fecha gravando o esperado, o contado e a diferença", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });
    await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "2" }],
      payments: [{ method: "cash", amount: "10.00" }],
    });

    // Esperado: 100 + 10 - 3 = 107. Contou 105: falta de 2.
    const fechada = await servico.fechar(ator, sessao.id, {
      countedAmount: "105.00",
      differenceReason: "Falta de 2,00 sem explicação",
    });

    expect(fechada.status).toBe("closed");
    expect(fechada.conferencia.esperado).toBe("107.000000");
    expect(fechada.conferencia.contado).toBe("105.000000");
    expect(fechada.conferencia.diferenca).toBe("-2.000000");
    expect(fechada.closedAt).not.toBeNull();
  });

  it("a conferência gravada não se recalcula quando um movimento muda depois", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });
    await servico.movimentar(ator, sessao.id, {
      kind: "supply",
      amount: "20.00",
      reason: "Reforço",
    });
    const fechada = await servico.fechar(ator, sessao.id, { countedAmount: "120.00" });
    expect(fechada.conferencia.diferenca).toBe("0.000000");

    // O fundo de troco corrigido no banco DEPOIS do fechamento nao pode
    // reescrever a conferencia que o operador assinou. O esperado da sessao
    // fechada sai da COLUNA gravada no fechamento; refazer a soma na leitura
    // daria 999 + 20 = 1019, e a diferenca viraria uma falta de 899 num turno
    // que fechou certo.
    await admin.update(sessions).set({ openingAmount: "999.00" }).where(eq(sessions.id, sessao.id));

    const relida = await servico.detalhe(ator, sessao.id);
    expect(relida.conferencia.esperado).toBe("120.000000");
    expect(relida.conferencia.diferenca).toBe("0.000000");
  });

  it("caixa fechado não aceita movimento nem venda", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });
    await servico.fechar(ator, sessao.id, { countedAmount: "100.00" });

    await expect(
      servico.movimentar(ator, sessao.id, { kind: "supply", amount: "10", reason: "x" }),
    ).rejects.toThrow(/está fechado/);
    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "cash", amount: "10" }],
      }),
    ).rejects.toThrow(/está fechado/);
    // Nem a venda chegou a ser criada: a conferencia da sessao vem ANTES.
    expect(vendas.vendidas).toHaveLength(0);
  });

  it("fechar duas vezes é recusado", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });
    await servico.fechar(ator, sessao.id, { countedAmount: "100.00" });

    await expect(servico.fechar(ator, sessao.id, { countedAmount: "999.00" })).rejects.toThrow(
      /está fechado/,
    );

    const [linha] = await admin.select().from(sessions).where(eq(sessions.id, sessao.id));
    expect(linha!.countedAmount).toBe("100.000000");
  });

  // ---------------------------------------------------------------------------
  // Listagens
  // ---------------------------------------------------------------------------

  it("a sessão aberta do terminal é o que a tela do balcão pergunta", async () => {
    expect(await servico.sessaoAberta(ator, terminal)).toBeNull();

    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "10" });
    const aberta = await servico.sessaoAberta(ator, terminal);
    expect(aberta?.id).toBe(sessao.id);

    await servico.fechar(ator, sessao.id, { countedAmount: "10" });
    expect(await servico.sessaoAberta(ator, terminal)).toBeNull();
  });

  it("a lista de terminais diz qual já tem caixa aberto", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "10" });
    const outro = await servico.criarTerminal(ator, {
      branchId: filial,
      code: "CX2",
      name: "Caixa 2",
      warehouseId: deposito,
    });

    const lista = await servico.listarTerminais(ator);
    expect(lista.find((t) => t.id === terminal)?.sessaoAberta).toBe(sessao.id);
    expect(lista.find((t) => t.id === outro.id)?.sessaoAberta).toBeNull();
  });

  it("o terminal sem depósito configurado recusa a venda, e diz por quê", async () => {
    const [semDeposito] = await admin
      .insert(terminals)
      .values({
        companyId: ator.companyId,
        branchId: filial,
        code: "CX9",
        name: "Caixa sem depósito",
        warehouseId: null,
      })
      .returning();

    const sessao = await servico.abrir(ator, { terminalId: semDeposito!.id, openingAmount: "10" });
    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "cash", amount: "10" }],
      }),
    ).rejects.toThrow(/não tem depósito configurado/);
    expect(vendas.vendidas).toHaveLength(0);
  });

  it("recusa cadastrar terminal com depósito que não existe, e diz por quê", async () => {
    await expect(
      servico.criarTerminal(ator, {
        branchId: filial,
        code: "CX8",
        name: "Caixa 8",
        warehouseId: uuidv7(),
      }),
    ).rejects.toThrow(/Depósito não encontrado/);
  });

  it("terminal desativado não abre caixa", async () => {
    await admin.update(terminals).set({ isActive: false }).where(eq(terminals.id, terminal));

    await expect(
      servico.abrir(ator, { terminalId: terminal, openingAmount: "10" }),
    ).rejects.toThrow(/desativado/);
  });

  // ---------------------------------------------------------------------------
  // O que o BANCO garante - a metade adversaria
  // ---------------------------------------------------------------------------

  it("o banco recusa pagamento e movimento numa sessão fechada, mesmo por SQL cru", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });
    await servico.fechar(ator, sessao.id, { countedAmount: "100.00" });

    // Por fora do servico, direto na tabela, como uma rota nova distraida ou um
    // script de correcao fariam. O gatilho e a barreira, e nao a conferencia da
    // aplicacao.
    await expect(
      admin.execute(sql`
        INSERT INTO pos_cash_movements (id, company_id, session_id, kind, amount, reason, occurred_at, created_at)
        VALUES (${uuidv7()}, ${ator.companyId}, ${sessao.id}, 'supply', 10, 'por fora', now(), now())
      `),
    ).rejects.toThrow();

    await expect(
      admin.execute(sql`
        INSERT INTO pos_payments (id, company_id, session_id, sale_id, method, amount, change_amount, occurred_at, created_at)
        VALUES (${uuidv7()}, ${ator.companyId}, ${sessao.id}, ${uuidv7()}, 'cash', 10, 0, now(), now())
      `),
    ).rejects.toThrow();
  });

  it("o banco recusa alterar e apagar o que já entrou na gaveta", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "100.00" });
    await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "1" }],
      payments: [{ method: "cash", amount: "3.50" }],
    });

    await expect(
      admin.execute(sql`UPDATE pos_payments SET amount = 999 WHERE session_id = ${sessao.id}`),
    ).rejects.toThrow();
    await expect(
      admin.execute(sql`DELETE FROM pos_payments WHERE session_id = ${sessao.id}`),
    ).rejects.toThrow();
  });

  // ---------------------------------------------------------------------------
  // Monitor do turno
  // ---------------------------------------------------------------------------

  it("o monitor lista cada venda do turno UMA vez, mesmo paga em duas formas", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "50" });
    await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "2" }],
      payments: [
        { method: "pix", amount: "5" },
        { method: "cash", amount: "10" },
      ],
    });
    await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "1" }],
      payments: [{ method: "debit", amount: "3.50" }],
    });

    const lista = await servico.vendasDoTurno(ator, sessao.id);
    expect(lista).toHaveLength(2);
    expect(lista[0]!.numero).toBe("PED-1");
    expect(lista[0]!.total).toBe("7.00");
    expect(lista[0]!.formas.map((f) => f.method).sort()).toEqual(["cash", "pix"]);
    expect(lista[1]!.formas).toEqual([
      expect.objectContaining({ method: "debit", amount: "3.500000" }),
    ]);
  });

  it("a venda que Vendas não devolve aparece sem número, e não com um número inventado", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "1" }],
      payments: [{ method: "pix", amount: "3.50" }],
    });
    vendas.vendidas = [];

    const [linha] = await servico.vendasDoTurno(ator, sessao.id);
    expect(linha!.numero).toBeNull();
    expect(linha!.total).toBeNull();
  });

  it("o monitor de um turno de outra empresa é recusado", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await expect(
      servico.vendasDoTurno({ companyId: uuidv7(), userId: ator.userId }, sessao.id),
    ).rejects.toThrow(/não encontrado/);
  });

  // ---------------------------------------------------------------------------
  // Vendas em espera
  // ---------------------------------------------------------------------------

  it("guarda a venda em espera e a lista no mesmo caixa, a mais antiga primeiro", async () => {
    const espera = new EsperaService(db);
    await espera.guardar(ator, terminal, {
      items: [{ codigo: "7891000100103", quantity: "2" }],
    });
    await espera.guardar(ator, terminal, {
      label: "Senhora da vela",
      customerId: cliente,
      customerName: "Consumidor",
      items: [{ codigo: "KG-BANANA", quantity: "0.5" }],
    });

    const lista = await espera.listar(ator, terminal);
    expect(lista.map((v) => v.label)).toEqual([null, "Senhora da vela"]);
    expect(lista[1]!.items).toEqual([{ codigo: "KG-BANANA", quantity: "0.5" }]);
    expect(lista[1]!.customerName).toBe("Consumidor");
  });

  it("a venda em espera sobrevive ao fechamento do turno", async () => {
    const espera = new EsperaService(db);
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await espera.guardar(ator, terminal, { items: [{ codigo: "7891000100103", quantity: "1" }] });
    await servico.fechar(ator, sessao.id, { countedAmount: "0" });

    expect(await espera.listar(ator, terminal)).toHaveLength(1);
  });

  it("retomar devolve a venda e a tira da lista", async () => {
    const espera = new EsperaService(db);
    const guardada = await espera.guardar(ator, terminal, {
      items: [{ codigo: "7891000100103", quantity: "3" }],
    });

    const retomada = await espera.retomar(ator, guardada.id);
    expect(retomada.items).toEqual([{ codigo: "7891000100103", quantity: "3" }]);
    expect(await espera.listar(ator, terminal)).toHaveLength(0);
  });

  it("dois caixas retomando a mesma venda ao mesmo tempo: só um a leva", async () => {
    const espera = new EsperaService(db);
    const guardada = await espera.guardar(ator, terminal, {
      items: [{ codigo: "7891000100103", quantity: "1" }],
    });

    const resultados = await Promise.allSettled([
      espera.retomar(ator, guardada.id),
      espera.retomar(ator, guardada.id),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const recusa = resultados.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(String(recusa.reason)).toMatch(/não existe mais/);
  });

  it("a venda em espera de outra empresa não aparece, não se guarda e não se retoma", async () => {
    const espera = new EsperaService(db);
    const guardada = await espera.guardar(ator, terminal, {
      items: [{ codigo: "7891000100103", quantity: "1" }],
    });
    const intruso = { companyId: uuidv7(), userId: ator.userId };

    await expect(espera.listar(intruso, terminal)).rejects.toThrow(/Terminal não encontrado/);
    await expect(
      espera.guardar(intruso, terminal, { items: [{ codigo: "X", quantity: "1" }] }),
    ).rejects.toThrow(/Terminal não encontrado/);
    await expect(espera.retomar(intruso, guardada.id)).rejects.toThrow(/não existe mais/);
    expect(await espera.listar(ator, terminal)).toHaveLength(1);
  });

  // ---------------------------------------------------------------------------
  // Troca e conta do cliente
  // ---------------------------------------------------------------------------

  async function saldoDe(customerId: string): Promise<string> {
    return (await conta.consultar(ator, customerId)).saldo;
  }

  it("troca sem levar nada: o que voltou vira crédito na loja e volta ao estoque", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    const banana = CATALOGO.get("KG-BANANA")!;
    const r = await conta.devolverParaCredito(ator, sessao.id, {
      customerId: maria,
      returned: [{ codigo: "KG-BANANA", quantity: "1", unitValue: "6.00" }],
    });
    expect(r.credito).toBe("6.000000");
    expect(await saldoDe(maria)).toBe("6.000000");
    expect(devolvidos).toEqual([{ exchangeId: r.exchangeId, productId: banana.id, quantity: "1" }]);
  });

  it("o consumidor padrão não guarda crédito: o crédito precisa de dono", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await expect(
      conta.devolverParaCredito(ator, sessao.id, {
        customerId: cliente,
        returned: [{ codigo: "KG-BANANA", quantity: "1", unitValue: "6.00" }],
      }),
    ).rejects.toThrow(/consumidor padrão do balcão não tem conta/);
  });

  it("recusa devolver por mais do que o preço de agora; abaixo, aceita", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await expect(
      conta.devolverParaCredito(ator, sessao.id, {
        customerId: maria,
        returned: [{ codigo: "KG-BANANA", quantity: "1", unitValue: "6.01" }],
      }),
    ).rejects.toThrow(/passa do preço de agora/);
    expect(await saldoDe(maria)).toBe("0.000000");

    await conta.devolverParaCredito(ator, sessao.id, {
      customerId: maria,
      returned: [{ codigo: "KG-BANANA", quantity: "1", unitValue: "5.40" }],
    });
    expect(await saldoDe(maria)).toBe("5.400000");
  });

  it("o que voltou com defeito dá crédito e NÃO volta ao estoque", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await conta.devolverParaCredito(ator, sessao.id, {
      customerId: maria,
      returned: [{ codigo: "KG-BANANA", quantity: "1", unitValue: "6.00", defective: true }],
    });
    expect(await saldoDe(maria)).toBe("6.000000");
    expect(devolvidos).toEqual([]);
  });

  it("o estoque fora do ar não desfaz a troca: o crédito já foi dado", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    estoqueFora = true;
    await conta.devolverParaCredito(ator, sessao.id, {
      customerId: maria,
      returned: [{ codigo: "KG-BANANA", quantity: "1", unitValue: "6.00" }],
    });
    expect(await saldoDe(maria)).toBe("6.000000");
  });

  it("troca levando MAIS: o crédito paga parte da venda e o cliente paga a diferença", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    // Devolve uma banana (6,00) e leva tres aguas (10,50): paga 4,50 no Pix.
    const cupom = await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "3" }],
      payments: [{ method: "pix", amount: "4.50" }],
      exchange: { returned: [{ codigo: "KG-BANANA", quantity: "1", unitValue: "6.00" }] },
    });
    expect(cupom.troca).toEqual({ credito: "6.000000", aplicado: "6.000000", sobra: "0.000000" });
    const linhas = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.company_id', ${ator.companyId}, true)`);
      return tx
        .select({ method: payments.method, amount: payments.amount })
        .from(payments)
        .where(eq(payments.saleId, cupom.saleId));
    });
    expect(linhas.map((l) => `${l.method}:${l.amount}`).sort()).toEqual([
      "exchange:6.000000",
      "pix:4.500000",
    ]);
    expect(devolvidos).toHaveLength(1);
  });

  it("troca levando MENOS: o que sobra vira crédito; sem cliente, recusa ANTES de vender", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    const troca = { returned: [{ codigo: "KG-BANANA", quantity: "1", unitValue: "6.00" }] };
    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [],
        exchange: troca,
      }),
    ).rejects.toThrow(/identifique o cliente/);
    expect(vendas.vendidas).toHaveLength(0);

    const cupom = await servico.vender(ator, sessao.id, {
      customerId: maria,
      items: [{ codigo: "7891000100103", quantity: "1" }],
      payments: [],
      exchange: troca,
    });
    expect(cupom.troca).toEqual({ credito: "6.000000", aplicado: "3.500000", sobra: "2.500000" });
    expect(await saldoDe(maria)).toBe("2.500000");
  });

  it("o crédito na loja paga uma compra, e não se usa o que não tem", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await conta.acertar(ator, maria, { amount: "2.50", reason: "credito de troca antiga" });

    await expect(
      servico.vender(ator, sessao.id, {
        customerId: maria,
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "store_credit", amount: "3.50" }],
      }),
    ).rejects.toThrow(/tem 2.500000 de crédito na loja/);
    expect(vendas.vendidas).toHaveLength(0);

    await servico.vender(ator, sessao.id, {
      customerId: maria,
      items: [{ codigo: "7891000100103", quantity: "1" }],
      payments: [
        { method: "store_credit", amount: "2.50" },
        { method: "cash", amount: "1.00" },
      ],
    });
    expect(await saldoDe(maria)).toBe("0.000000");
  });

  it("crédito e crediário exigem o cliente identificado", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await expect(
      servico.vender(ator, sessao.id, {
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "account", amount: "3.50" }],
      }),
    ).rejects.toThrow(/identifique o cliente/);
  });

  it("crediário: só com limite liberado, e nunca acima dele", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    const fiado = (valor: string, qtd: string) =>
      servico.vender(ator, sessao.id, {
        customerId: maria,
        items: [{ codigo: "7891000100103", quantity: qtd }],
        payments: [{ method: "account", amount: valor }],
      });

    await expect(fiado("3.50", "1")).rejects.toThrow(/não tem crediário liberado/);
    await conta.definirLimite(ator, maria, "10");
    await fiado("7.00", "2");
    expect(await saldoDe(maria)).toBe("-7.000000");
    await expect(fiado("7.00", "2")).rejects.toThrow(/comporta mais 3.000000/);
    expect(vendas.vendidas).toHaveLength(1);
  });

  it("receber o crediário em dinheiro põe o valor na gaveta, e só até a dívida", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await conta.acertar(ator, maria, { amount: "-7", reason: "caderno de papel" });

    const depois = await conta.receber(ator, sessao.id, {
      customerId: maria,
      amount: "5",
      method: "cash",
    });
    expect(depois.saldo).toBe("-2.000000");
    const detalhe = await servico.detalhe(ator, sessao.id);
    expect(detalhe.conferencia.esperado).toBe("5.000000");

    await expect(
      conta.receber(ator, sessao.id, { customerId: maria, amount: "3", method: "pix" }),
    ).rejects.toThrow(/receba no máximo esse valor/);

    await conta.receber(ator, sessao.id, { customerId: maria, amount: "2", method: "pix" });
    // Pix nao passa pela gaveta.
    expect((await servico.detalhe(ator, sessao.id)).conferencia.esperado).toBe("5.000000");
    expect(await saldoDe(maria)).toBe("0.000000");
  });

  it("o acerto manual registra a dívida antiga acima do limite, com motivo", async () => {
    await conta.acertar(ator, maria, { amount: "-50", reason: "caderno de papel" });
    expect(await saldoDe(maria)).toBe("-50.000000");
    const extrato = await conta.extrato(ator, maria);
    expect(extrato).toEqual([
      expect.objectContaining({ kind: "adjust", amount: "-50.000000", reason: "caderno de papel" }),
    ]);
  });

  it("dois caixas usando o mesmo crédito ao mesmo tempo: só um passa", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await conta.acertar(ator, maria, { amount: "3.50", reason: "credito" });
    const usar = () =>
      servico.vender(ator, sessao.id, {
        customerId: maria,
        items: [{ codigo: "7891000100103", quantity: "1" }],
        payments: [{ method: "store_credit", amount: "3.50" }],
      });
    const resultados = await Promise.allSettled([usar(), usar()]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await saldoDe(maria)).toBe("0.000000");
  });

  it("o BANCO recusa o estado proibido mesmo por SQL cru", async () => {
    await conta.definirLimite(ator, maria, "10");
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    await servico.vender(ator, sessao.id, {
      items: [{ codigo: "7891000100103", quantity: "1" }],
      payments: [{ method: "pix", amount: "3.50" }],
    });
    const venda = vendas.vendidas[0]!.id;
    const lancar = (kind: string, valor: string) =>
      admin.execute(sql`
        INSERT INTO pos_account_entries (id, company_id, customer_id, kind, amount, sale_id)
        VALUES (${uuidv7()}, ${ator.companyId}, ${maria}, ${kind}, ${valor}, ${venda})
      `);

    // Usar credito que nao existe.
    await expect(lancar("store_credit_used", "-1")).rejects.toThrow();
    // Passar do limite do crediario.
    await expect(lancar("account_sale", "-10.01")).rejects.toThrow();
    // Sinal trocado: credito de troca negativo nao vira debito calado.
    await expect(lancar("receipt", "-5")).rejects.toThrow();
    // Dentro do limite passa; e o saldo e o que o GATILHO soma.
    await lancar("account_sale", "-10");
    // A aplicacao escrevendo o saldo a mao: o gatilho joga fora e recalcula.
    await admin.execute(sql`
      UPDATE pos_customer_accounts SET balance = 999 WHERE customer_id = ${maria}
    `);
    expect(await saldoDe(maria)).toBe("-10.000000");
    // Lancamento nao se edita nem se apaga.
    await expect(
      admin.execute(sql`UPDATE pos_account_entries SET amount = -1 WHERE customer_id = ${maria}`),
    ).rejects.toThrow();
    await expect(
      admin.execute(sql`DELETE FROM pos_account_entries WHERE customer_id = ${maria}`),
    ).rejects.toThrow();
  });

  it("a conta de um cliente não aparece para outra empresa", async () => {
    await conta.acertar(ator, maria, { amount: "5", reason: "credito" });
    const outra = uuidv7();
    await admin.execute(sql`
      INSERT INTO companies (id, legal_name, document) VALUES (${outra}, 'Globex', '22222222000122')
    `);
    const linhas = await withTenantTransaction(db, outra, (tx) =>
      tx.execute(sql`SELECT count(*)::int AS n FROM pos_customer_accounts`),
    );
    expect((linhas.rows[0] as { n: number }).n).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // Orcamento puxado no caixa
  // ---------------------------------------------------------------------------

  function orcamentoDeTeste(status = "quote"): OrcamentoParaOBalcao {
    return {
      id: uuidv7(),
      numero: "ORC-7",
      status,
      customerId: maria,
      cliente: "Maria",
      discount: "0",
      itens: [{ codigo: "7891000100103", description: "Água 500ml", quantity: "2", discount: "0" }],
    };
  }

  it("puxar lista só os abertos; o convertido é recusado com o motivo", async () => {
    const aberto = orcamentoDeTeste();
    const fechado = orcamentoDeTeste("cancelled");
    vendas.orcamentos.set(aberto.id, aberto);
    vendas.orcamentos.set(fechado.id, fechado);
    const lista = await servico.orcamentosAbertos(ator);
    expect(lista.itens.map((o) => o.id)).toEqual([aberto.id]);
    expect((await servico.orcamentoParaPuxar(ator, aberto.id)).itens).toHaveLength(1);
    await expect(servico.orcamentoParaPuxar(ator, fechado.id)).rejects.toThrow(
      /não está mais em aberto/,
    );
    await expect(servico.orcamentoParaPuxar(ator, uuidv7())).rejects.toThrow(/não encontrado/);
  });

  it("vender o orçamento puxado encerra o orçamento com o número da venda", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    const orc = orcamentoDeTeste();
    vendas.orcamentos.set(orc.id, orc);
    const cupom = await servico.vender(ator, sessao.id, {
      customerId: maria,
      quoteId: orc.id,
      items: [{ codigo: "7891000100103", quantity: "2" }],
      payments: [{ method: "pix", amount: "7.00" }],
    });
    expect(vendas.encerrados).toEqual([{ id: orc.id, numero: cupom.numero }]);

    // O mesmo orcamento de novo (outro caixa, outro clique): recusado ANTES.
    await expect(
      servico.vender(ator, sessao.id, {
        customerId: maria,
        quoteId: orc.id,
        items: [{ codigo: "7891000100103", quantity: "2" }],
        payments: [{ method: "pix", amount: "7.00" }],
      }),
    ).rejects.toThrow(/não está mais em aberto/);
    expect(vendas.vendidas).toHaveLength(1);
  });

  it("falhar ao encerrar o orçamento não desfaz a venda", async () => {
    const sessao = await servico.abrir(ator, { terminalId: terminal, openingAmount: "0" });
    const orc = orcamentoDeTeste();
    vendas.orcamentos.set(orc.id, orc);
    vendas.falharAoEncerrar = true;
    const cupom = await servico.vender(ator, sessao.id, {
      quoteId: orc.id,
      items: [{ codigo: "7891000100103", quantity: "1" }],
      payments: [{ method: "pix", amount: "3.50" }],
    });
    expect(cupom.numero).toBe("PED-1");
  });
});
