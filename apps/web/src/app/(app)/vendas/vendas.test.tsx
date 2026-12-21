import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * Telas de Vendas.
 *
 * O que estes casos protegem nao e o desenho: e o que a tela PROMETE. Uma venda
 * concluida sem querer tira mercadoria do estoque, e a descoberta acontece na
 * conferencia do mes.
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
  usePathname: () => "/vendas",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  redirect: (destino: string) => redirecionou(destino),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const { ListaDeVendas } = await import("./lista");
const { FichaDaVenda } = await import("./[orderId]/ficha");
const { FormularioDeVenda } = await import("./formulario");
const { criarVenda, moverVenda, lancarSinal, definirPrevisao } = await import("./acoes");
const { PainelDaEncomenda } = await import("./[orderId]/encomenda");
const { ListaDeEncomendas } = await import("./encomendas/lista");
import type { VendaDetalhe, VendaResumo } from "./tipos";

const RESUMO: VendaResumo = {
  id: "01a0-venda",
  quoteNumber: "ORC-000001",
  orderNumber: null,
  customerId: "01a0-cliente",
  customerName: "Padaria Central",
  status: "quote",
  total: "83.700000",
  issuedAt: "2026-08-20T12:00:00.000Z",
  expectedDate: null,
  depositTotal: "0.000000",
};

function detalhe(parcial: Partial<VendaDetalhe> = {}): VendaDetalhe {
  return {
    ...RESUMO,
    branchId: "01a0-matriz",
    warehouseId: "01a0-cd",
    salespersonId: null,
    itemsTotal: "83.700000",
    discount: "0",
    addition: "0",
    freight: "0",
    commissionRate: null,
    commissionValue: null,
    baixaPendente: false,
    notes: null,
    sinais: [],
    saldoAPagar: "83.700000",
    items: [
      {
        id: "01a0-item",
        productId: "01a0-arroz",
        description: "ARR-005 — Arroz 5kg",
        unitCode: "UN",
        quantity: "3.000000",
        unitPrice: "27.900000",
        discount: "0",
        total: "83.700000",
      },
    ],
    eventos: [
      { fromStatus: null, toStatus: "quote", reason: null, occurredAt: "2026-08-20T12:00:00.000Z" },
    ],
    proximos: ["confirmed", "cancelled"],
    ...parcial,
  };
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("a lista", () => {
  it("mostra o número que o cliente cita: o de pedido quando existe", () => {
    const { rerender } = render(
      <ListaDeVendas
        vendas={[RESUMO]}
        total={1}
        page={1}
        pageSize={25}
        moeda="BRL"
        filtrada={false}
      />,
    );
    expect(screen.getByText("ORC-000001")).toBeInTheDocument();

    rerender(
      <ListaDeVendas
        vendas={[{ ...RESUMO, orderNumber: "PED-000001" }]}
        total={1}
        page={1}
        pageSize={25}
        moeda="BRL"
        filtrada={false}
      />,
    );
    expect(screen.getByText("PED-000001")).toBeInTheDocument();
  });

  it("fala a palavra que quem atende usa, e não o nome técnico do estado", () => {
    render(
      <ListaDeVendas
        vendas={[{ ...RESUMO, status: "fulfilled" }]}
        total={1}
        page={1}
        pageSize={25}
        moeda="BRL"
        filtrada={false}
      />,
    );
    expect(screen.getByText("Vendido")).toBeInTheDocument();
    expect(screen.queryByText("fulfilled")).not.toBeInTheDocument();
  });

  it("usa a moeda da empresa", () => {
    render(
      <ListaDeVendas
        vendas={[RESUMO]}
        total={1}
        page={1}
        pageSize={25}
        moeda="USD"
        filtrada={false}
      />,
    );
    expect(screen.getByText(/\$/)).toBeInTheDocument();
  });
});

describe("a ficha", () => {
  it("oferece só as transições que o servidor permite", () => {
    // A tabela de transicoes mora no dominio; a tela nao pode inventar botao
    // que a API vai recusar.
    render(
      <FichaDaVenda
        venda={detalhe()}
        moeda="BRL"
        podeMover
        podeCancelar
        mover={async () => ({ ok: true })}
      />,
    );
    expect(screen.getByRole("button", { name: "Confirmar pedido" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Concluir venda" })).not.toBeInTheDocument();
  });

  it("diz o que cada passo FAZ, e não só o nome do botão", () => {
    // "Concluir venda" nao diz que o estoque sai. A frase abaixo do botao diz.
    render(
      <FichaDaVenda
        venda={detalhe({ status: "confirmed", proximos: ["fulfilled", "cancelled"] })}
        moeda="BRL"
        podeMover
        podeCancelar
        mover={async () => ({ ok: true })}
      />,
    );
    expect(screen.getByText(/Baixa o estoque/)).toBeInTheDocument();
  });

  it("quem não pode cancelar não vê o botão de cancelar", () => {
    render(
      <FichaDaVenda
        venda={detalhe()}
        moeda="BRL"
        podeMover
        podeCancelar={false}
        mover={async () => ({ ok: true })}
      />,
    );
    expect(screen.getByRole("button", { name: "Confirmar pedido" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar" })).not.toBeInTheDocument();
  });

  it("pede o MOTIVO em cancelamento e devolução", () => {
    // Meses depois, "por que este pedido foi cancelado" e a pergunta que
    // aparece - e sem o campo ela nao tem resposta.
    render(
      <FichaDaVenda
        venda={detalhe()}
        moeda="BRL"
        podeMover
        podeCancelar
        mover={async () => ({ ok: true })}
      />,
    );
    expect(screen.getByLabelText(/^Motivo/)).toBeInTheDocument();
  });

  it("um documento fechado não oferece ação nenhuma", () => {
    render(
      <FichaDaVenda
        venda={detalhe({ status: "cancelled", proximos: [] })}
        moeda="BRL"
        podeMover
        podeCancelar
        mover={async () => ({ ok: true })}
      />,
    );
    expect(screen.queryByText("O que fazer agora")).not.toBeInTheDocument();
  });
});

describe("o formulário", () => {
  it("mostra o desconto a todos, com o limite de quem edita ao lado", () => {
    // O desconto tem TAMANHO agora: o campo aparece, e a dica diz ate onde a
    // pessoa vai, para a recusa da API nao ser surpresa.
    render(
      <FormularioDeVenda
        clientes={[{ id: "c", rotulo: "Cliente" }]}
        depositos={[]}
        filiais={[{ id: "f", rotulo: "001 — Matriz" }]}
        limiteDeDesconto="7.5"
        acao={async () => ({ ok: true })}
      />,
    );
    expect(screen.getAllByLabelText(/^Desconto/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Seu limite: 7,5%/)).toBeInTheDocument();
  });

  it("avisa ANTES de editar o orçamento cujo desconto passa do limite", () => {
    // 83,70 com 15 de desconto no total: 15 / 83,70 e 17,9%.
    const comDesconto = detalhe({ discount: "15", itemsTotal: "83.700000" });
    const { rerender } = render(
      <FormularioDeVenda
        venda={comDesconto}
        clientes={[{ id: "c", rotulo: "Cliente" }]}
        depositos={[]}
        filiais={[{ id: "f", rotulo: "001 — Matriz" }]}
        limiteDeDesconto="10"
        acao={async () => ({ ok: true })}
      />,
    );
    expect(screen.getByText(/desconto acima do seu limite/)).toBeInTheDocument();

    for (const limite of ["20", null]) {
      rerender(
        <FormularioDeVenda
          venda={comDesconto}
          clientes={[{ id: "c", rotulo: "Cliente" }]}
          depositos={[]}
          filiais={[{ id: "f", rotulo: "001 — Matriz" }]}
          limiteDeDesconto={limite}
          acao={async () => ({ ok: true })}
        />,
      );
      expect(screen.queryByText(/desconto acima do seu limite/)).not.toBeInTheDocument();
    }
  });

  it("remover um item do meio remove AQUELE, e não desloca o que foi digitado", async () => {
    render(
      <FormularioDeVenda
        clientes={[{ id: "c", rotulo: "Cliente" }]}
        depositos={[]}
        filiais={[{ id: "f", rotulo: "001 — Matriz" }]}
        limiteDeDesconto="0"
        acao={async () => ({ ok: true })}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Adicionar item" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Adicionar item" }));
    });

    const codigos = () => screen.getAllByLabelText(/^Produto/) as HTMLInputElement[];
    await act(async () => {
      fireEvent.change(codigos()[0]!, { target: { value: "A-1" } });
      fireEvent.change(codigos()[1]!, { target: { value: "B-2" } });
      fireEvent.change(codigos()[2]!, { target: { value: "C-3" } });
    });

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Remover este item/ })[1]!);
    });

    expect(codigos().map((i) => i.value)).toEqual(["A-1", "C-3"]);
  });
});

describe("as ações", () => {
  it("descarta a linha em branco que a tela sempre oferece", async () => {
    chamarApi.mockResolvedValueOnce({
      ok: true,
      data: { items: [{ id: "01a0-p", sku: "ARR-005", barcode: null }] },
    });
    chamarApi.mockResolvedValueOnce({ ok: true, data: { id: "01a0-nova" } });

    const dados = new FormData();
    dados.set("branchId", "01a01111-1111-7111-8111-111111111111");
    dados.set("customerId", "01a02222-2222-7222-8222-222222222222");
    dados.append("items.productCode", "ARR-005");
    dados.append("items.quantity", "3");
    // A linha vazia do fim.
    dados.append("items.productCode", "");
    dados.append("items.quantity", "");

    await criarVenda({ ok: true }, dados);

    expect(chamarApi).toHaveBeenLastCalledWith(
      "/sales/orders",
      expect.objectContaining({
        body: expect.objectContaining({
          items: [{ productId: "01a0-p", quantity: "3" }],
        }),
      }),
    );
  });

  it("código que não existe volta como erro NAQUELE item", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: { items: [] } });

    const dados = new FormData();
    dados.set("branchId", "01a01111-1111-7111-8111-111111111111");
    dados.set("customerId", "01a02222-2222-7222-8222-222222222222");
    dados.append("items.productCode", "NAO-EXISTE");
    dados.append("items.quantity", "1");

    const estado = await criarVenda({ ok: true }, dados);

    expect(estado.ok).toBe(false);
    expect(estado.campos?.["items.0.productCode"]).toMatch(/Nenhum produto/);
    expect(chamarApi).toHaveBeenCalledTimes(1);
  });

  it("mover a venda revalida o ESTOQUE também", async () => {
    // Concluir baixa mercadoria: a tela de estoque fica desatualizada se ela
    // nao for revalidada junto.
    chamarApi.mockResolvedValue({ ok: true, data: { status: "fulfilled" } });
    const dados = new FormData();
    dados.set("orderId", "01a0-venda");
    dados.set("to", "fulfilled");

    const estado = await moverVenda({ ok: true }, dados);

    expect(estado.mensagem).toMatch(/estoque foi baixado/i);
    expect(revalidatePath).toHaveBeenCalledWith("/estoque");
  });
});

describe("a encomenda", () => {
  const nada = vi.fn(async () => ({ ok: true }) as const);
  const confirmada = (parcial: Partial<VendaDetalhe> = {}) =>
    detalhe({ status: "confirmed", orderNumber: "PED-000001", ...parcial });

  function painel(venda: VendaDetalhe, permissoes: Partial<Record<"r" | "d" | "m", boolean>> = {}) {
    return render(
      <PainelDaEncomenda
        venda={venda}
        moeda="BRL"
        podeReceber={permissoes.r ?? true}
        podeDevolver={permissoes.d ?? true}
        podeMudarData={permissoes.m ?? true}
        lancar={nada}
        definirData={nada}
      />,
    );
  }

  it("orçamento não recebe sinal, e a tela diz por quê", () => {
    painel(detalhe());
    expect(screen.queryByRole("button", { name: /Receber sinal/ })).toBeNull();
    expect(screen.getByText(/confirme o pedido/)).toBeTruthy();
  });

  it("pedido confirmado sem sinal só oferece receber", () => {
    painel(confirmada());
    expect(screen.getByRole("button", { name: "Receber sinal" })).toBeTruthy();
    expect(screen.queryByLabelText("Operação")).toBeNull();
  });

  it("com sinal, quem pode devolver escolhe a operação; quem não pode, não vê", () => {
    const comSinal = confirmada({ depositTotal: "50.000000", saldoAPagar: "33.700000" });
    painel(comSinal);
    expect(screen.getByLabelText("Operação")).toBeTruthy();
    cleanup();

    painel(comSinal, { d: false });
    expect(screen.queryByLabelText("Operação")).toBeNull();
    expect(screen.getByRole("button", { name: "Receber sinal" })).toBeTruthy();
  });

  it("cancelado com sinal avisa que o sinal ficou retido e só oferece devolver", () => {
    painel(detalhe({ status: "cancelled", depositTotal: "50.000000" }));
    expect(screen.getByText(/sinal retido/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Devolver sinal" })).toBeTruthy();
  });

  it("mostra a devolução como valor negativo, e o que falta pagar", () => {
    painel(
      confirmada({
        depositTotal: "30.000000",
        saldoAPagar: "53.700000",
        sinais: [
          {
            id: "s1",
            kind: "deposit",
            amount: "50.000000",
            method: "pix",
            receivedAt: "2026-08-20T12:00:00.000Z",
            notes: null,
          },
          {
            id: "s2",
            kind: "refund",
            amount: "20.000000",
            method: "cash",
            receivedAt: "2026-08-21T12:00:00.000Z",
            notes: null,
          },
        ],
      }),
    );
    expect(screen.getByText(/-\s?R\$\s?20,00|R\$\s?-20,00/)).toBeTruthy();
    expect(screen.getByText(/53,70/)).toBeTruthy();
  });

  it("venda concluída sem sinal nem data não mostra o painel", () => {
    const { container } = painel(detalhe({ status: "fulfilled" }));
    expect(container.innerHTML).toBe("");
  });

  it("a devolução vai para a rota de devolução, que exige gerente", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("orderId", "01a0-venda");
    dados.set("kind", "refund");
    dados.set("amount", "20.00");
    dados.set("method", "cash");

    const estado = await lancarSinal({ ok: true }, dados);

    expect(estado.ok).toBe(true);
    expect(chamarApi).toHaveBeenLastCalledWith(
      "/sales/orders/01a0-venda/deposit-refunds",
      expect.objectContaining({ method: "POST" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/vendas/encomendas");
  });

  it("a recusa do banco volta como erro na tela, e não como sucesso", async () => {
    chamarApi.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "O sinal passa do total do pedido.",
        details: [],
        traceId: "t",
      },
    });
    const dados = new FormData();
    dados.set("orderId", "01a0-venda");
    dados.set("kind", "deposit");
    dados.set("amount", "999");
    dados.set("method", "pix");

    const estado = await lancarSinal({ ok: true }, dados);
    expect(estado.ok).toBe(false);
    expect(chamarApi).toHaveBeenLastCalledWith(
      "/sales/orders/01a0-venda/deposits",
      expect.anything(),
    );
  });

  it("a data prometida vai como texto AAAA-MM-DD, sem fuso", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("orderId", "01a0-venda");
    dados.set("expectedDate", "2026-12-24");
    await definirPrevisao({ ok: true }, dados);
    expect(chamarApi).toHaveBeenLastCalledWith(
      "/sales/orders/01a0-venda/expected-date",
      expect.objectContaining({ method: "PUT", body: { expectedDate: "2026-12-24" } }),
    );
  });

  it("a lista marca a atrasada e a de hoje pelo calendário da loja", () => {
    render(
      <ListaDeEncomendas
        vendas={[
          {
            ...RESUMO,
            id: "a",
            customerName: "Ana",
            status: "confirmed",
            expectedDate: "2026-12-20",
          },
          {
            ...RESUMO,
            id: "b",
            customerName: "Bia",
            status: "confirmed",
            expectedDate: "2026-12-21",
          },
          {
            ...RESUMO,
            id: "c",
            customerName: "Caio",
            status: "confirmed",
            expectedDate: "2026-12-22",
          },
          { ...RESUMO, id: "d", customerName: "Duda", status: "confirmed", expectedDate: null },
        ]}
        total={4}
        page={1}
        pageSize={20}
        hoje="2026-12-21"
        moeda="BRL"
      />,
    );
    expect(screen.getAllByText("atrasada")).toHaveLength(1);
    expect(screen.getAllByText("hoje")).toHaveLength(1);
    expect(screen.getByText("sem data")).toBeTruthy();
    expect(screen.getByText("20/12/2026")).toBeTruthy();
  });
});
