import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * Telas de Compras.
 *
 * O que estes casos protegem nao e o desenho: e o que a tela PROMETE. Duas
 * promessas em particular, e as duas custam dinheiro quando quebram:
 *
 *   1. O que a tela chama de "previsto" NAO e o custo. Confundir os dois faria
 *      alguem conferir o numero errado ao fechar o mes com o fornecedor.
 *   2. Recebimento nao se marca. Um botao "marcar como recebido" contradiria a
 *      API - e a tela que oferece o que a API recusa e uma tela que mente.
 */

const chamarApi = vi.fn();
const revalidatePath = vi.fn();
const redirecionou = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/compras",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  redirect: (destino: string) => redirecionou(destino),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const { ListaDeCompras } = await import("./lista");
const { FichaDaCompra } = await import("./[orderId]/ficha");
const { FormularioDeRecebimento } = await import("./[orderId]/recebimento");
const { FormularioDeCompra } = await import("./formulario");
const { receberMercadoria, moverCompra, criarCompra } = await import("./acoes");
import { condicaoLegivel } from "./tipos";
import type { CompraDetalhe, CompraResumo } from "./tipos";

const RESUMO: CompraResumo = {
  id: "01a0-compra",
  quoteNumber: "COT-000001",
  orderNumber: "PC-000001",
  supplierId: "01a0-fornecedor",
  supplierName: "Distribuidora Sul",
  status: "ordered",
  total: "180.000000",
  issuedAt: "2026-08-20T12:00:00.000Z",
  expectedAt: "2026-09-01",
};

function detalhe(parcial: Partial<CompraDetalhe> = {}): CompraDetalhe {
  return {
    ...RESUMO,
    branchId: "01a0-matriz",
    buyerId: null,
    warehouseId: "01a0-cd",
    paymentTerms: "30/60",
    itemsTotal: "180.000000",
    discount: "0",
    freight: "0",
    insurance: "0",
    otherCosts: "0",
    notes: null,
    items: [
      {
        id: "01a0-item",
        productId: "01a0-arroz",
        description: "ARR-005 — Arroz 5kg",
        unitCode: "UN",
        quantity: "5.000000",
        unitPrice: "20.000000",
        discount: "0",
        total: "100.000000",
        receivedQuantity: "2.000000",
        pendingQuantity: "3.000000",
      },
    ],
    eventos: [],
    recebimentos: [],
    proximos: ["cancelled"],
    aceitaRecebimento: true,
    ...parcial,
  };
}

const DEPOSITOS = [{ id: "01a0-cd", rotulo: "CD — Central" }];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  chamarApi.mockReset();
});

describe("a lista de compras", () => {
  it("mostra o número de PEDIDO quando ele existe", () => {
    // É o número que o fornecedor cita ao telefone; o de cotação já não serve.
    render(
      <ListaDeCompras
        compras={[RESUMO]}
        total={1}
        page={1}
        pageSize={25}
        moeda="BRL"
        filtrada={false}
      />,
    );
    expect(screen.getByText("PC-000001")).toBeTruthy();
    expect(screen.queryByText("COT-000001")).toBeNull();
  });

  it("mostra o número de cotação enquanto não há pedido", () => {
    render(
      <ListaDeCompras
        compras={[{ ...RESUMO, orderNumber: null, status: "quote" }]}
        total={1}
        page={1}
        pageSize={25}
        moeda="BRL"
        filtrada={false}
      />,
    );
    expect(screen.getByText("COT-000001")).toBeTruthy();
  });

  it("diz que a situação é 'Recebido em parte', e não o nome técnico", () => {
    render(
      <ListaDeCompras
        compras={[{ ...RESUMO, status: "partially_received" }]}
        total={1}
        page={1}
        pageSize={25}
        moeda="BRL"
        filtrada={false}
      />,
    );
    expect(screen.getByText("Recebido em parte")).toBeTruthy();
    expect(screen.queryByText("partially_received")).toBeNull();
  });
});

describe("a ficha da compra", () => {
  it("NÃO oferece botão de marcar recebimento", () => {
    // A regra inteira do módulo, do lado da tela. A API recusa `received` e
    // `partially_received`; um botão aqui prometeria o que ela nega.
    render(
      <FichaDaCompra
        compra={detalhe({ proximos: ["cancelled"] })}
        moeda="BRL"
        podeMover
        podeCancelar
        podeRetomar
        mover={moverCompra}
        retomar={vi.fn()}
      />,
    );
    expect(screen.queryByText(/marcar como recebido/i)).toBeNull();
    expect(screen.queryByText(/Recebido em parte/i)).toBeNull();
    expect(screen.getByText("Cancelar")).toBeTruthy();
  });

  it("chama o total do pedido de PREVISTO", () => {
    // O custo real sai da nota do fornecedor. Chamar isto de "total" sem mais
    // nada faria conferir o número errado no fechamento com o fornecedor.
    render(
      <FichaDaCompra
        compra={detalhe()}
        moeda="BRL"
        podeMover
        podeCancelar
        podeRetomar
        mover={moverCompra}
        retomar={vi.fn()}
      />,
    );
    expect(screen.getByText("Total previsto")).toBeTruthy();
  });

  it("mostra o que FALTA de cada item", () => {
    // A coluna que o comprador procura: é ela que diz se cabe cobrar o
    // fornecedor pelo que não entregou.
    render(
      <FichaDaCompra
        compra={detalhe()}
        moeda="BRL"
        podeMover
        podeCancelar
        podeRetomar
        mover={moverCompra}
        retomar={vi.fn()}
      />,
    );
    // `getAllByText`: a tabela repete o cabecalho na versao de celular, e o
    // componente e o mesmo que o resto do sistema usa.
    expect(screen.getAllByText("Falta").length).toBeGreaterThan(0);
    expect(screen.getAllByText("3").length).toBeGreaterThan(0);
  });

  it("avisa quando a mercadoria não entrou no estoque", () => {
    // O modo de falha visível. Sem o aviso, a pendência só apareceria para quem
    // abrisse esta ficha por acaso.
    render(
      <FichaDaCompra
        compra={detalhe({
          recebimentos: [
            {
              id: "01a0-rec",
              receiptNumber: "REC-000001",
              supplierDocument: "NF 1234",
              receivedAt: "2026-08-21T12:00:00.000Z",
              warehouseId: "01a0-cd",
              itemsTotal: "40.000000",
              freight: "12.000000",
              insurance: "0",
              otherCosts: "0",
              discount: "0",
              total: "52.000000",
              estoquePendente: true,
              items: [
                {
                  orderItemId: "01a0-item",
                  productId: "01a0-arroz",
                  quantity: "2.000000",
                  unitCost: "26.000000",
                  totalCost: "52.000000",
                },
              ],
            },
          ],
        })}
        moeda="BRL"
        podeMover
        podeCancelar
        podeRetomar
        mover={moverCompra}
        retomar={vi.fn()}
      />,
    );
    expect(screen.getByRole("status").textContent).toMatch(/não chegou a entrar no estoque/);
    expect(screen.getByText("Aplicar no estoque")).toBeTruthy();
  });

  it("mostra o CUSTO por unidade de cada linha recebida, e não só o preço", () => {
    // É a diferença entre 20 e 26 que explica por que o custo médio do produto
    // subiu. Sem este número na tela, ninguém consegue explicar.
    render(
      <FichaDaCompra
        compra={detalhe({
          recebimentos: [
            {
              id: "01a0-rec",
              receiptNumber: "REC-000001",
              supplierDocument: null,
              receivedAt: "2026-08-21T12:00:00.000Z",
              warehouseId: "01a0-cd",
              itemsTotal: "40.000000",
              freight: "12.000000",
              insurance: "0",
              otherCosts: "0",
              discount: "0",
              total: "52.000000",
              estoquePendente: false,
              items: [
                {
                  orderItemId: "01a0-item",
                  productId: "01a0-arroz",
                  quantity: "2.000000",
                  unitCost: "26.000000",
                  totalCost: "52.000000",
                },
              ],
            },
          ],
        })}
        moeda="BRL"
        podeMover
        podeCancelar
        podeRetomar
        mover={moverCompra}
        retomar={vi.fn()}
      />,
    );
    expect(screen.getByText(/custo R\$\s*26,00 por unidade/)).toBeTruthy();
  });

  it("esconde 'Cancelar' de quem não tem a permissão", () => {
    render(
      <FichaDaCompra
        compra={detalhe({ proximos: ["cancelled"] })}
        moeda="BRL"
        podeMover
        podeCancelar={false}
        podeRetomar
        mover={moverCompra}
        retomar={vi.fn()}
      />,
    );
    expect(screen.queryByText("Cancelar")).toBeNull();
  });
});

describe("o formulário de recebimento", () => {
  it("sugere a quantidade que FALTA, e não a pedida", () => {
    // O caso comum é chegar o que falta. Sugerir a quantidade pedida faria a
    // segunda remessa nascer com um número que a API recusa.
    render(
      <FormularioDeRecebimento
        compra={detalhe()}
        depositos={DEPOSITOS}
        acao={receberMercadoria}
        moeda="BRL"
      />,
    );
    const quantidade = screen.getByLabelText(/Quantidade/) as HTMLInputElement;
    expect(quantidade.value).toBe("3");
  });

  it("não oferece linha para o item já recebido por completo", () => {
    // Oferecer um campo que só pode ser recusado é pior do que não oferecê-lo.
    const { container } = render(
      <FormularioDeRecebimento
        compra={detalhe({
          items: [
            {
              ...detalhe().items[0]!,
              receivedQuantity: "5.000000",
              pendingQuantity: "0.000000",
            },
          ],
        })}
        depositos={DEPOSITOS}
        acao={receberMercadoria}
        moeda="BRL"
      />,
    );
    // Sem itens pendentes, o formulário inteiro some.
    expect(container.textContent).toBe("");
  });

  it("diz que é o que a NOTA cobrou que forma o custo", () => {
    render(
      <FormularioDeRecebimento
        compra={detalhe()}
        depositos={DEPOSITOS}
        acao={receberMercadoria}
        moeda="BRL"
      />,
    );
    expect(screen.getByText(/é isto que forma o custo/)).toBeTruthy();
  });
});

describe("a ação de receber", () => {
  it("descarta a linha sem quantidade, e não manda zero", async () => {
    // Numa remessa parcial a pessoa preenche só o que veio. Mandar zero seria
    // pedir para a API recusar o que ela nem quis receber.
    chamarApi.mockResolvedValue({ ok: true, data: { recebimentos: [] } });
    const dados = new FormData();
    dados.set("orderId", "01a0-compra");
    dados.set("warehouseId", "01a0-cd");
    dados.append("items.orderItemId", "item-1");
    dados.append("items.quantity", "2");
    dados.append("items.unitPrice", "");
    dados.append("items.orderItemId", "item-2");
    dados.append("items.quantity", "");
    dados.append("items.unitPrice", "");

    await receberMercadoria({ ok: null } as never, dados);

    const [, opcoes] = chamarApi.mock.calls[0]!;
    expect((opcoes as { body: { items: unknown[] } }).body.items).toEqual([
      { orderItemId: "item-1", quantity: "2" },
    ]);
  });

  it("recusa o recebimento sem nenhuma quantidade, sem chamar a API", async () => {
    const dados = new FormData();
    dados.set("orderId", "01a0-compra");
    dados.set("warehouseId", "01a0-cd");
    dados.append("items.orderItemId", "item-1");
    dados.append("items.quantity", "");

    const estado = await receberMercadoria({ ok: null } as never, dados);
    expect(estado.ok).toBe(false);
    expect(chamarApi).not.toHaveBeenCalled();
  });

  it("manda o preço da nota quando ele foi informado", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { recebimentos: [] } });
    const dados = new FormData();
    dados.set("orderId", "01a0-compra");
    dados.set("warehouseId", "01a0-cd");
    dados.append("items.orderItemId", "item-1");
    dados.append("items.quantity", "2");
    dados.append("items.unitPrice", "21.50");

    await receberMercadoria({ ok: null } as never, dados);
    const [, opcoes] = chamarApi.mock.calls[0]!;
    expect((opcoes as { body: { items: unknown[] } }).body.items).toEqual([
      { orderItemId: "item-1", quantity: "2", unitPrice: "21.50" },
    ]);
  });

  it("nao promete estoque quando a mercadoria NAO entrou", async () => {
    // A mentira mais cara que esta tela pode contar: quem le "entrou no
    // estoque" nao vai conferir o saldo, e a divergencia aparece no
    // inventario, meses depois.
    chamarApi.mockResolvedValue({
      ok: true,
      data: { recebimentos: [{ estoquePendente: true }] },
    });
    const dados = new FormData();
    dados.set("orderId", "01a0-compra");
    dados.set("warehouseId", "01a0-cd");
    dados.append("items.orderItemId", "item-1");
    dados.append("items.quantity", "2");

    const estado = await receberMercadoria({ ok: null } as never, dados);
    expect(estado.ok).toBe(true);
    expect(estado.mensagem).toMatch(/NÃO entrou no estoque/);
  });

  it("promete estoque quando a mercadoria entrou", async () => {
    chamarApi.mockResolvedValue({
      ok: true,
      data: { recebimentos: [{ estoquePendente: false }] },
    });
    const dados = new FormData();
    dados.set("orderId", "01a0-compra");
    dados.set("warehouseId", "01a0-cd");
    dados.append("items.orderItemId", "item-1");
    dados.append("items.quantity", "2");

    const estado = await receberMercadoria({ ok: null } as never, dados);
    expect(estado.mensagem).toMatch(/entrou no estoque com o custo de aquisição/);
  });

  it("revalida o estoque: a entrada mudou o saldo", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { recebimentos: [] } });
    const dados = new FormData();
    dados.set("orderId", "01a0-compra");
    dados.set("warehouseId", "01a0-cd");
    dados.append("items.orderItemId", "item-1");
    dados.append("items.quantity", "2");

    await receberMercadoria({ ok: null } as never, dados);
    expect(revalidatePath).toHaveBeenCalledWith("/estoque");
  });
});

describe("o fornecedor fora da janela de 200", () => {
  it("mantém o fornecedor DESTE documento na lista, mesmo fora dos 200", () => {
    // Sem isto, editar uma cotação de um fornecedor que caiu da janela mostrava
    // o campo vazio — e salvar trocaria o fornecedor sem ninguém pedir.
    render(
      <FormularioDeCompra
        compra={detalhe({ supplierName: "Distribuidora Sul" })}
        fornecedores={[{ id: "outro", rotulo: "Outro Fornecedor" }]}
        depositos={DEPOSITOS}
        filiais={[{ id: "01a0-matriz", rotulo: "001 — Matriz" }]}
        acao={criarCompra}
      />,
    );
    const select = screen.getByLabelText(/^Fornecedor/) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toContain("Distribuidora Sul");
  });

  it("mantém o depósito desativado depois da cotação, em vez de tirá-lo ao salvar", () => {
    render(
      <FormularioDeCompra
        compra={detalhe({ warehouseId: "01a0-desativado" })}
        fornecedores={[]}
        depositos={DEPOSITOS}
        filiais={[{ id: "01a0-matriz", rotulo: "001 — Matriz" }]}
        acao={criarCompra}
      />,
    );
    const select = screen.getByLabelText(/^Depósito/) as HTMLSelectElement;
    expect(select.value).toBe("01a0-desativado");
    expect(select.selectedOptions[0]?.textContent).toMatch(/desativado ou removido/);
  });

  it("oferece o CNPJ/CPF como caminho para quem não está na lista", () => {
    render(
      <FormularioDeCompra
        fornecedores={[]}
        depositos={DEPOSITOS}
        filiais={[{ id: "01a0-matriz", rotulo: "001 — Matriz" }]}
        acao={criarCompra}
      />,
    );
    expect(screen.getByLabelText(/CNPJ\/CPF do fornecedor/)).toBeTruthy();
  });

  it("resolve o fornecedor pelo documento, com correspondência EXATA", async () => {
    // Aproximação não serve: comprar do fornecedor errado põe um título a pagar
    // no nome de quem não vendeu nada.
    chamarApi.mockImplementation((caminho: string) => {
      if (caminho.startsWith("/registry/partners")) {
        return Promise.resolve({
          ok: true,
          data: { items: [{ id: "achado", document: "11222333000181" }] },
        });
      }
      if (caminho.startsWith("/registry/products")) {
        return Promise.resolve({
          ok: true,
          data: { items: [{ id: "prod-1", sku: "A", barcode: null }] },
        });
      }
      return Promise.resolve({ ok: true, data: { id: "nova-compra" } });
    });

    const dados = new FormData();
    dados.set("branchId", "01a0-matriz");
    dados.set("supplierId", "");
    dados.set("supplierDocument", "11.222.333/0001-81");
    dados.append("items.productCode", "A");
    dados.append("items.quantity", "1");

    await criarCompra({ ok: null } as never, dados).catch(() => undefined);

    // A busca vai com o documento SEM pontuação: é assim que ele é guardado, e
    // com a pontuação a consulta não acharia nada.
    const busca = chamarApi.mock.calls.find((c) => String(c[0]).startsWith("/registry/partners"));
    // E pelo filtro EXATO, e nao pela busca por trecho (`q`), que devolvia
    // quem CONTEM os digitos e deixava o cadastro certo cair fora da pagina.
    expect(String(busca?.[0])).toMatch(/document=11222333000181/);
    expect(String(busca?.[0])).not.toMatch(/[?&]q=/);
    // E o pedido sai com o id RESOLVIDO, e não com o campo vazio do select.
    const criacao = chamarApi.mock.calls.find((c) => String(c[0]) === "/purchases/orders");
    expect((criacao?.[1] as { body: { supplierId: string } }).body.supplierId).toBe("achado");
  });

  it("recusa o documento que não corresponde a nenhum fornecedor", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { items: [] } });

    const dados = new FormData();
    dados.set("branchId", "01a0-matriz");
    dados.set("supplierId", "");
    dados.set("supplierDocument", "99999999000199");
    dados.append("items.productCode", "");
    dados.append("items.quantity", "");

    const estado = await criarCompra({ ok: null } as never, dados);
    expect(estado.ok).toBe(false);
    expect(estado.mensagem).toMatch(/Nenhum fornecedor ativo com o documento/);
  });

  it("pede o fornecedor quando não veio nem lista nem documento", async () => {
    const dados = new FormData();
    dados.set("branchId", "01a0-matriz");
    dados.append("items.productCode", "");
    dados.append("items.quantity", "");

    const estado = await criarCompra({ ok: null } as never, dados);
    expect(estado.ok).toBe(false);
    expect(estado.mensagem).toMatch(/Escolha o fornecedor na lista, ou informe o CNPJ\/CPF/);
  });
});

describe("a condição de pagamento em palavras", () => {
  it("chama de à vista o que não tem prazo", () => {
    // "0 dias" faria quem lê procurar o que há de errado com o campo.
    expect(condicaoLegivel(null)).toBe("À vista");
    expect(condicaoLegivel("")).toBe("À vista");
    expect(condicaoLegivel("0")).toBe("À vista");
  });

  it("conta as parcelas quando há mais de uma", () => {
    expect(condicaoLegivel("30")).toBe("30 dias");
    expect(condicaoLegivel("30/60/90")).toBe("3x — 30, 60, 90 dias");
  });
});
