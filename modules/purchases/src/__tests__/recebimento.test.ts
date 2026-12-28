import { and, eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, paraInteiro, paraTexto, type Database } from "@nexora/core";
import { ComprasService, type Ator } from "../application/compras.service.js";
import type {
  CatalogoParaCompra,
  EntradaDeEstoque,
  EstoqueParaCompra,
  FinanceiroDaCompra,
  ProdutoParaCompra,
} from "../application/ports.js";
import { purchaseOrderItems, purchaseOrders, purchaseReceipts } from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * O fluxo de Compras, com dublês no lugar dos outros modulos.
 *
 * Dublês porque a regra que se quer exercitar e DESTE modulo - o que vai para o
 * estoque, com que custo, e em que ordem -, e nao a do Estoque. Um teste que
 * subisse os quatro modulos provaria as duas coisas juntas e nao diria qual
 * delas quebrou quando quebrasse.
 *
 * O banco, porem, e real e com o papel restrito: o gatilho que mantem o
 * recebido e o status e metade da regra, e um dublê de banco esconderia
 * exatamente a metade que mais importa.
 */
describe("o fluxo de compra, do pedido ao recebimento", () => {
  let admin: Database;
  let db: Database;
  let servico: ComprasService;
  let estoque: EstoqueDublê;
  let financeiro: FinanceiroDublê;
  let ator: Ator;
  let filial: string;
  let fornecedor: string;
  let deposito: string;
  let produtoA: string;
  let produtoB: string;

  /** Guarda o que recebeu, para o teste perguntar o que foi lancado. */
  class EstoqueDublê implements EstoqueParaCompra {
    lancamentos: { referenciaId: string; itens: readonly EntradaDeEstoque[] }[] = [];
    /** Liga para simular a recusa da entrada - o caso da retomada. */
    recusar = false;

    async entrar(
      _ator: { companyId: string; userId: string },
      referenciaId: string,
      itens: readonly EntradaDeEstoque[],
    ): Promise<void> {
      if (this.recusar) throw new Error("saldo indisponível no depósito");
      this.lancamentos.push({ referenciaId, itens });
    }

    async depositoAtivo(): Promise<boolean> {
      return true;
    }
  }

  class FinanceiroDublê implements FinanceiroDaCompra {
    emitidos: { receiptId: string; total: string; paymentTerms: string | null }[] = [];

    async emitirTitulosDaCompra(
      _ator: { companyId: string; userId: string },
      recebimento: {
        receiptId: string;
        total: string;
        paymentTerms: string | null;
      },
    ): Promise<readonly string[]> {
      this.emitidos.push({
        receiptId: recebimento.receiptId,
        total: recebimento.total,
        paymentTerms: recebimento.paymentTerms,
      });
      return [uuidv7()];
    }
  }

  const catalogo: CatalogoParaCompra = {
    async produto(companyId, productId) {
      const encontrados = await catalogo.produtos(companyId, [productId]);
      return encontrados.get(productId) ?? null;
    },
    async produtos(_companyId, productIds) {
      const mapa = new Map<string, ProdutoParaCompra>();
      for (const id of productIds) {
        if (id !== produtoA && id !== produtoB) continue;
        mapa.set(id, {
          id,
          sku: id === produtoA ? "SKU-A" : "SKU-B",
          name: id === produtoA ? "Produto A" : "Produto B",
          unitCode: "UN",
          casasDaUnidade: 0,
          costPrice: "10",
        });
      }
      return mapa;
    },
    async fornecedor(_companyId, partnerId) {
      return partnerId === fornecedor ? { id: fornecedor, name: "Fornecedor Acme" } : null;
    },
    async fornecedores(_companyId, partnerIds) {
      return new Map(
        partnerIds.filter((id) => id === fornecedor).map((id) => [id, "Fornecedor Acme"]),
      );
    },
    async atualizarPrecosDaEntrada() {},
  };

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    estoque = new EstoqueDublê();
    financeiro = new FinanceiroDublê();
    servico = new ComprasService(db, catalogo, estoque, financeiro);

    const [empresa] = await admin
      .insert(companies)
      .values({ legalName: "Acme Ltda", document: "11111111000111" })
      .returning();
    ator = { companyId: empresa!.id, userId: uuidv7() };

    const [criada] = await admin
      .insert(branches)
      .values({
        companyId: empresa!.id,
        code: "001",
        name: "Matriz",
        isHeadquarters: true,
      })
      .returning();
    filial = criada!.id;

    fornecedor = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${fornecedor}, ${empresa!.id}, ARRAY['supplier']::text[], 'company', 'Fornecedor Acme')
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
      VALUES (${produtoA}, ${empresa!.id}, 'SKU-A', 'Produto A', ${unidade}, 'a'),
             (${produtoB}, ${empresa!.id}, 'SKU-B', 'Produto B', ${unidade}, 'b')
    `);

    deposito = uuidv7();
    await admin.execute(sql`
      INSERT INTO inventory_warehouses (id, company_id, branch_id, code, name, is_active)
      VALUES (${deposito}, ${empresa!.id}, ${filial}, 'DEP', 'Deposito', true)
    `);
  });

  it("a cotacao nasce com numero proprio e sem numero de pedido", async () => {
    const compra = await criarCotacao();
    expect(compra.status).toBe("quote");
    expect(compra.quoteNumber).toMatch(/^COT/);
    // O numero de PEDIDO so nasce quando ela virar pedido: cotacao descartada
    // nao pode queimar numero da serie que o fornecedor cita ao telefone.
    expect(compra.orderNumber).toBeNull();
  });

  it("o numero de pedido sai na emissao, e nao antes", async () => {
    const compra = await criarCotacao();
    const emitida = await servico.mudarEstado(ator, compra.id, "ordered");
    expect(emitida.status).toBe("ordered");
    expect(emitida.orderNumber).toMatch(/^PC/);
    // O da cotacao continua la: o documento e o mesmo, e o historico dele nao
    // se apaga no avanco.
    expect(emitida.quoteNumber).toBe(compra.quoteNumber);
  });

  it("recusa marcar recebimento a mao, e diz o que fazer no lugar", async () => {
    // A regra inteira do modulo. Sem esta recusa, a API deixaria marcar
    // "recebido" sem mercadoria nenhuma ter entrado, e o estoque discordaria do
    // pedido para sempre.
    const compra = await criarCotacao();
    await servico.mudarEstado(ator, compra.id, "ordered");
    await expect(servico.mudarEstado(ator, compra.id, "received")).rejects.toThrow(
      /Recebimento não se marca/,
    );
    await expect(servico.mudarEstado(ator, compra.id, "partially_received")).rejects.toThrow(
      /Recebimento não se marca/,
    );
  });

  it("nao recebe uma cotacao: primeiro se emite o pedido", async () => {
    const compra = await criarCotacao();
    await expect(
      servico.receber(ator, compra.id, {
        warehouseId: deposito,
        items: [{ orderItemId: compra.items[0]!.id, quantity: "1" }],
      }),
    ).rejects.toThrow(/Emita o pedido antes de receber/);
  });

  it("o recebimento parcial move o pedido e deixa o saldo pendente", async () => {
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;

    const depois = await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      supplierDocument: "NF 1234",
      items: [{ orderItemId: itemA.id, quantity: "4" }],
    });

    expect(depois.status).toBe("partially_received");
    const linha = depois.items.find((i) => i.id === itemA.id)!;
    expect(linha.receivedQuantity).toBe("4.000000");
    expect(linha.pendingQuantity).toBe("6.000000");
    expect(depois.recebimentos).toHaveLength(1);
    expect(depois.recebimentos[0]!.supplierDocument).toBe("NF 1234");
  });

  it("a segunda remessa fecha o pedido", async () => {
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    const itemB = compra.items.find((i) => i.productId === produtoB)!;

    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "10" }],
    });
    const depois = await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemB.id, quantity: "5" }],
    });

    expect(depois.status).toBe("received");
    expect(depois.recebimentos).toHaveLength(2);
    expect(depois.proximos).toEqual([]);
  });

  it("recusa a remessa que passa do pedido, dizendo quanto ainda cabe", async () => {
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "7" }],
    });

    await expect(
      servico.receber(ator, compra.id, {
        warehouseId: deposito,
        items: [{ orderItemId: itemA.id, quantity: "4" }],
      }),
    ).rejects.toThrow(/ainda cabem 3.000000/);
  });

  it("recusa receber um item que nao e do pedido", async () => {
    const outra = await pedidoEmitido();
    const compra = await pedidoEmitido();
    await expect(
      servico.receber(ator, compra.id, {
        warehouseId: deposito,
        items: [{ orderItemId: outra.items[0]!.id, quantity: "1" }],
      }),
    ).rejects.toThrow(/não pertence ao pedido/);
  });

  it("o frete da NOTA entra no custo de aquisicao, rateado por valor", async () => {
    // O ponto da fase. Dois itens, 100 e 50 de mercadoria, 30 de frete: o
    // rateio por valor da 20 e 10, e o custo unitario sai da soma - nao do
    // preco que o fornecedor cobrou.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!; // 10 x 10 = 100
    const itemB = compra.items.find((i) => i.productId === produtoB)!; // 5 x 10 = 50

    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      freight: "30",
      items: [
        { orderItemId: itemA.id, quantity: "10" },
        { orderItemId: itemB.id, quantity: "5" },
      ],
    });

    const lancado = estoque.lancamentos.at(-1)!;
    const doA = lancado.itens.find((i) => i.productId === produtoA)!;
    const doB = lancado.itens.find((i) => i.productId === produtoB)!;
    // (100 + 20) / 10 e (50 + 10) / 5.
    expect(doA.unitCost).toBe("12.000000");
    expect(doB.unitCost).toBe("12.000000");
  });

  it("o custo lancado no estoque fecha com o total do recebimento", async () => {
    // A invariante que o rateio existe para garantir, verificada de ponta a
    // ponta: a soma do que entrou no estoque e exatamente o que o recebimento
    // diz ter custado - nem um centesimo de centavo a mais.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    const itemB = compra.items.find((i) => i.productId === produtoB)!;

    const depois = await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      // Valores escolhidos para a divisao NAO ser exata.
      freight: "17.77",
      insurance: "2.22",
      otherCosts: "1.11",
      discount: "3.33",
      items: [
        { orderItemId: itemA.id, quantity: "3" },
        { orderItemId: itemB.id, quantity: "5" },
      ],
    });

    const recebimento = depois.recebimentos[0]!;
    const somaDosCustos = recebimento.items.reduce(
      (total, l) => total + paraInteiro(l.totalCost),
      0n,
    );
    expect(paraTexto(somaDosCustos)).toBe(recebimento.total);
  });

  it("o desconto do item entra na PROPORCAO do que veio", async () => {
    // Um desconto negociado sobre a quantidade inteira, aplicado por completo
    // na primeira remessa, faria a primeira entrar barata demais e a ultima,
    // cara demais - as duas erradas, e a media certa. So aparece quando alguem
    // compara o custo de duas entradas do mesmo produto.
    const compra = await criarCotacao({ descontoDoItemA: "20" }); // 10 x 10 - 20 = 80
    await servico.mudarEstado(ator, compra.id, "ordered");
    const itemA = compra.items.find((i) => i.productId === produtoA)!;

    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "5" }],
    });
    const primeira = estoque.lancamentos.at(-1)!.itens[0]!;

    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "5" }],
    });
    const segunda = estoque.lancamentos.at(-1)!.itens[0]!;

    // Metade da quantidade leva metade do desconto: (50 - 10) / 5 = 8, nas duas.
    expect(primeira.unitCost).toBe("8.000000");
    expect(segunda.unitCost).toBe(primeira.unitCost);
  });

  it("o titulo a pagar sai do RECEBIMENTO, com a condicao do pedido", async () => {
    // O passivo nasce no recebimento, e nao no pedido: promessa nao e divida, e
    // quem deve ao fornecedor deve pelo que recebeu.
    const compra = await pedidoEmitido({ paymentTerms: "30/60" });
    const itemA = compra.items.find((i) => i.productId === produtoA)!;

    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "4" }],
    });

    expect(financeiro.emitidos).toHaveLength(1);
    expect(financeiro.emitidos[0]!.paymentTerms).toBe("30/60");
    // Recebimento parcial gera titulo parcial: 4 x 10 = 40.
    expect(financeiro.emitidos[0]!.total).toBe("40.000000");
  });

  it("a recusa da entrada NAO derruba a resposta, e o recebimento fica retomavel", async () => {
    // A revisao da fase encontrou aqui o defeito mais caro do modulo: a
    // excecao subia, quem via o erro tentava de novo, e a segunda tentativa
    // criava um SEGUNDO recebimento da mesma mercadoria - com um segundo
    // titulo a pagar. A empresa pagaria duas vezes pela mesma carga.
    //
    // A resposta certa e de sucesso, trazendo `estoquePendente`: a remessa ESTA
    // registrada, e o que faltou tem botao proprio.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    estoque.recusar = true;

    const depois = await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "4" }],
    });

    // O recebimento existe, e o recebido foi contado: o que chegou, chegou.
    expect(depois.status).toBe("partially_received");
    expect(depois.recebimentos).toHaveLength(1);
    expect(depois.recebimentos[0]!.estoquePendente).toBe(true);
    expect(estoque.lancamentos).toHaveLength(0);

    const pendentes = await servico.recebimentosPendentes(ator);
    expect(pendentes).toHaveLength(1);

    // E a retomada funciona.
    estoque.recusar = false;
    await servico.aplicarNoEstoque(ator, pendentes[0]!.id);
    expect(estoque.lancamentos).toHaveLength(1);
    expect((await servico.detalhe(ator, compra.id)).recebimentos[0]!.estoquePendente).toBe(false);
  });

  it("a entrada recusada DEVOLVE a reivindicacao, e nao trava a retomada", async () => {
    // A reivindicacao marca `stock_applied_at` ANTES de lancar, para que dois
    // cliques simultaneos nao dupliquem a mercadoria. Sem devolve-la na falha,
    // o recebimento ficaria marcado como aplicado sem estar - e a retomada
    // passaria batido achando que nao ha o que fazer, que e a pior combinacao:
    // mercadoria fora do estoque e nenhum caminho de volta.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    estoque.recusar = true;

    const depois = await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "4" }],
    });
    const recebimento = depois.recebimentos[0]!;
    expect(recebimento.estoquePendente).toBe(true);

    // A retomada tambem falha, e continua devolvendo a reivindicacao.
    await expect(servico.aplicarNoEstoque(ator, recebimento.id)).rejects.toThrow(
      /saldo indisponível/,
    );
    expect((await servico.detalhe(ator, compra.id)).recebimentos[0]!.estoquePendente).toBe(true);

    // Quando o problema passa, a retomada entra.
    estoque.recusar = false;
    await servico.aplicarNoEstoque(ator, recebimento.id);
    expect(estoque.lancamentos).toHaveLength(1);
  });

  it("duas linhas do MESMO item somam antes da conferencia", async () => {
    // A tela manda uma linha por item, mas a API aceita a lista que vier. Cada
    // linha era conferida contra o mesmo `receivedQuantity`, que ainda nao
    // mudou: duas de 3 num saldo de 5 passavam as duas, e a constraint do banco
    // derrubava o INSERT com o erro cru do PostgreSQL - exatamente o desfecho
    // que a conferencia existe para evitar.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!; // 10 pedidas

    await expect(
      servico.receber(ator, compra.id, {
        warehouseId: deposito,
        items: [
          { orderItemId: itemA.id, quantity: "6" },
          { orderItemId: itemA.id, quantity: "6" },
        ],
      }),
    ).rejects.toThrow(/ainda cabem 10.000000, e a remessa traz 12.000000/);
  });

  it("duas linhas do mesmo item que CABEM somadas sao aceitas", async () => {
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;

    const depois = await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [
        { orderItemId: itemA.id, quantity: "4" },
        { orderItemId: itemA.id, quantity: "6" },
      ],
    });
    expect(depois.items.find((i) => i.id === itemA.id)!.receivedQuantity).toBe("10.000000");
  });

  it("recusa a fracao que a unidade nao aceita ANTES de gravar", async () => {
    // Sem esta conferencia o recebimento passava, o Estoque recusava a fracao
    // DEPOIS - fora da transacao - e a remessa ficava registrada sem
    // mercadoria, pendente para sempre: a retomada seria recusada pelo mesmo
    // motivo, e nao havia caminho de volta.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;

    await expect(
      servico.receber(ator, compra.id, {
        warehouseId: deposito,
        items: [{ orderItemId: itemA.id, quantity: "2.5" }],
      }),
    ).rejects.toThrow(/não aceita esta fração/);

    // E nada ficou gravado: a recusa acontece antes da escrita.
    expect((await servico.detalhe(ator, compra.id)).recebimentos).toHaveLength(0);
  });

  it("recusa a data que o JavaScript rolaria em silencio", async () => {
    // `new Date("2026-02-30")` NAO e Invalid Date: o JavaScript devolve 2 de
    // marco, calado. A data do recebimento vira o vencimento de cada parcela, e
    // andaria dois dias sem que nada acusasse.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;

    await expect(
      servico.receber(ator, compra.id, {
        warehouseId: deposito,
        receivedAt: "2026-02-30",
        items: [{ orderItemId: itemA.id, quantity: "1" }],
      }),
    ).rejects.toThrow(/inexistente/);
  });

  it("a recusa do DOMINIO chega como 400, e nao como 500", async () => {
    // As frases do dominio foram escritas para quem esta com a nota na mao. Sem
    // a traducao, o filtro do NestJS ve um erro que nao e HTTP e responde 500
    // INTERNAL: a mensagem certa existe e nunca chega.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;

    const erro = await servico
      .receber(ator, compra.id, {
        warehouseId: deposito,
        // Desconto maior que a mercadoria: 2 x 20 = 40, desconto de 500.
        discount: "500",
        items: [{ orderItemId: itemA.id, quantity: "2" }],
      })
      .catch((e: unknown) => e);

    expect((erro as { status?: number }).status).toBe(400);
    // A frase e a do `custoDeAquisicao`, que roda antes do total do documento -
    // e diz a coisa mais util: o desconto deixaria um ITEM com custo negativo.
    expect((erro as Error).message).toMatch(/custo de um item negativo/);
  });

  it("a condicao de pagamento invalida tambem chega como 400", async () => {
    const erro = await servico
      .criar(ator, { ...entradaPadrao(), paymentTerms: "90/60/30" })
      .catch((e: unknown) => e);
    expect((erro as { status?: number }).status).toBe(400);
    expect((erro as Error).message).toMatch(/ordem crescente/);
  });

  it("a retomada de um recebimento JA aplicado nao lanca de novo", async () => {
    // Sem isto, quem clicasse duas vezes em "retomar" duplicaria a mercadoria
    // no estoque - e o segundo lancamento nao teria como ser distinguido de
    // uma remessa de verdade.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    const depois = await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "4" }],
    });

    expect(estoque.lancamentos).toHaveLength(1);
    await servico.aplicarNoEstoque(ator, depois.recebimentos[0]!.id);
    await servico.aplicarNoEstoque(ator, depois.recebimentos[0]!.id);
    expect(estoque.lancamentos).toHaveLength(1);
    expect(financeiro.emitidos).toHaveLength(1);
  });

  it("a falha do Financeiro NAO desfaz o recebimento", async () => {
    // O comentario no servico promete isto, e este caso e o que faz a promessa
    // valer - defeito 5 do CLAUDE.md. A mercadoria ja esta no galpao; recusar o
    // fato consumado porque o financeiro nao respondeu seria o modulo errado
    // dando a palavra final.
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    financeiro.emitirTitulosDaCompra = async () => {
      throw new Error("plano de contas não configurado");
    };

    const depois = await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "4" }],
    });

    expect(depois.status).toBe("partially_received");
    expect(estoque.lancamentos).toHaveLength(1);
    expect(depois.recebimentos[0]!.estoquePendente).toBe(false);
  });

  it("cancelar depois de uma remessa nao devolve o que ja entrou", async () => {
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "4" }],
    });

    const cancelada = await servico.mudarEstado(
      ator,
      compra.id,
      "cancelled",
      "fornecedor avisou que não manda o resto",
    );
    expect(cancelada.status).toBe("cancelled");
    // A mercadoria que chegou continua contada, e nenhum estorno foi lancado:
    // cancelar o saldo nao e devolver o que ja chegou.
    expect(cancelada.items.find((i) => i.id === itemA.id)!.receivedQuantity).toBe("4.000000");
    expect(estoque.lancamentos).toHaveLength(1);
  });

  it("nao recebe mais nada depois de cancelado", async () => {
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    await servico.mudarEstado(ator, compra.id, "cancelled");
    await expect(
      servico.receber(ator, compra.id, {
        warehouseId: deposito,
        items: [{ orderItemId: itemA.id, quantity: "1" }],
      }),
    ).rejects.toThrow(/não recebe mais mercadoria/);
  });

  it("so a cotacao aceita edicao", async () => {
    const compra = await criarCotacao();
    const editada = await servico.atualizar(ator, compra.id, {
      ...entradaPadrao(),
      notes: "com observação",
    });
    expect(editada.notes).toBe("com observação");

    await servico.mudarEstado(ator, compra.id, "ordered");
    await expect(servico.atualizar(ator, compra.id, entradaPadrao())).rejects.toThrow(
      /Só uma cotação aceita edição/,
    );
  });

  it("recusa a condicao de pagamento invalida na CRIACAO", async () => {
    // E nao no recebimento: descobrir que "30/trinta" nao e uma condicao no dia
    // em que a mercadoria chega deixaria o recebimento sem titulo, com a nota
    // do fornecedor na mao.
    await expect(
      servico.criar(ator, { ...entradaPadrao(), paymentTerms: "90/60/30" }),
    ).rejects.toThrow(/ordem crescente/);
  });

  it("o que esta A CAMINHO desconta o que ja chegou", async () => {
    const compra = await pedidoEmitido();
    const itemA = compra.items.find((i) => i.productId === produtoA)!;
    expect(await servico.aCaminho(ator, produtoA)).toBe("10.000000");

    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: itemA.id, quantity: "4" }],
    });
    expect(await servico.aCaminho(ator, produtoA)).toBe("6.000000");
  });

  it("compra cancelada sai do que esta a caminho", async () => {
    const compra = await pedidoEmitido();
    expect(await servico.aCaminho(ator, produtoA)).toBe("10.000000");
    await servico.mudarEstado(ator, compra.id, "cancelled");
    // Mercadoria de pedido cancelado nao esta a caminho, e conta-la faria o
    // comprador deixar de pedir o que precisa.
    expect(await servico.aCaminho(ator, produtoA)).toBe("0.000000");
  });

  it("a lista traz o nome do fornecedor sem repetir a pergunta", async () => {
    await pedidoEmitido();
    await pedidoEmitido();
    const pagina = await servico.listar(ator, {});
    expect(pagina.total).toBe(2);
    expect(pagina.items.every((c) => c.supplierName === "Fornecedor Acme")).toBe(true);
  });

  it("a aplicacao nunca grava received_quantity", async () => {
    // A coluna e do gatilho. Este caso confere pelo lado da APLICACAO o que o
    // teste de isolamento confere pelo lado do banco: nem o caminho normal a
    // escreve.
    const compra = await pedidoEmitido();
    const [antes] = await admin
      .select({ q: purchaseOrderItems.receivedQuantity })
      .from(purchaseOrderItems)
      .where(
        and(
          eq(purchaseOrderItems.companyId, ator.companyId),
          eq(purchaseOrderItems.id, compra.items[0]!.id),
        ),
      );
    expect(antes!.q).toBe("0.000000");

    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: compra.items[0]!.id, quantity: "2" }],
    });

    const [depois] = await admin
      .select({ q: purchaseOrderItems.receivedQuantity })
      .from(purchaseOrderItems)
      .where(
        and(
          eq(purchaseOrderItems.companyId, ator.companyId),
          eq(purchaseOrderItems.id, compra.items[0]!.id),
        ),
      );
    expect(depois!.q).toBe("2.000000");
  });

  it("o recebimento guarda o numero da serie propria", async () => {
    const compra = await pedidoEmitido();
    await servico.receber(ator, compra.id, {
      warehouseId: deposito,
      items: [{ orderItemId: compra.items[0]!.id, quantity: "1" }],
    });
    const [linha] = await admin
      .select({ numero: purchaseReceipts.receiptNumber })
      .from(purchaseReceipts)
      .where(eq(purchaseReceipts.companyId, ator.companyId));
    expect(linha!.numero).toMatch(/^REC/);
  });

  it("a SEGUNDA filial tambem consegue emitir e receber", async () => {
    // O defeito que so aparece no cliente que cresceu, depois da venda:
    // `allocateNumber` sequencia por filial, e as duas comecam em 1. Com a
    // unicidade por (empresa, numero) - sem a filial -, a primeira remessa da
    // segunda filial colidia em REC000001. E nao adiantava tentar de novo: o
    // rollback desfaz o incremento da sequencia, entao a proxima tentativa
    // pedia o mesmo numero. A filial ficava travada para sempre.
    const [outra] = await admin
      .insert(branches)
      .values({
        companyId: ator.companyId,
        code: "002",
        name: "Filial",
        isHeadquarters: false,
      })
      .returning();

    const naMatriz = await pedidoEmitido();
    await servico.receber(ator, naMatriz.id, {
      warehouseId: deposito,
      items: [{ orderItemId: naMatriz.items[0]!.id, quantity: "1" }],
    });

    const cotacao = await servico.criar(ator, { ...entradaPadrao(), branchId: outra!.id });
    const naFilial = await servico.mudarEstado(ator, cotacao.id, "ordered");
    const depois = await servico.receber(ator, naFilial.id, {
      warehouseId: deposito,
      items: [{ orderItemId: naFilial.items[0]!.id, quantity: "1" }],
    });

    expect(depois.recebimentos).toHaveLength(1);
    // O MESMO numero nas duas filiais, e isso e o esperado: cada
    // estabelecimento tem a propria serie, como no talao de notas. O que
    // identifica o documento e o par (filial, numero).
    const daMatriz = await servico.detalhe(ator, naMatriz.id);
    expect(depois.recebimentos[0]!.receiptNumber).toBe(daMatriz.recebimentos[0]!.receiptNumber);
    expect(depois.orderNumber).toBe(naMatriz.orderNumber);
  });

  it("o pedido sem itens nao e emitido", async () => {
    // A cotacao nasce com itens; este caso cobre o documento que perdeu os
    // itens por outro caminho - o banco permite, e a emissao nao pode permitir.
    const compra = await criarCotacao();
    await admin.delete(purchaseOrderItems).where(eq(purchaseOrderItems.orderId, compra.id));
    await expect(servico.mudarEstado(ator, compra.id, "ordered")).rejects.toThrow(
      /sem itens não é um pedido/,
    );
  });

  it("um pedido de outra empresa nao e encontrado", async () => {
    const compra = await criarCotacao();
    const outra = { companyId: uuidv7(), userId: ator.userId };
    await expect(servico.detalhe(outra, compra.id)).rejects.toThrow(/não encontrada/);
  });

  function entradaPadrao(extras: { descontoDoItemA?: string } = {}) {
    return {
      branchId: filial,
      supplierId: fornecedor,
      warehouseId: deposito,
      items: [
        {
          productId: produtoA,
          quantity: "10",
          unitPrice: "10",
          ...(extras.descontoDoItemA ? { discount: extras.descontoDoItemA } : {}),
        },
        { productId: produtoB, quantity: "5", unitPrice: "10" },
      ],
    };
  }

  async function criarCotacao(extras: { descontoDoItemA?: string } = {}) {
    return servico.criar(ator, entradaPadrao(extras));
  }

  async function pedidoEmitido(extras: { paymentTerms?: string } = {}) {
    const compra = await servico.criar(ator, { ...entradaPadrao(), ...extras });
    return servico.mudarEstado(ator, compra.id, "ordered");
  }

  /** Usado pelos casos que precisam olhar o documento cru. */
  async function _pedidoCru(id: string) {
    const [linha] = await admin.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
    return linha!;
  }
  void _pedidoCru;
});
