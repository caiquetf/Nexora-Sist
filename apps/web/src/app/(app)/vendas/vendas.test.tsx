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
const { criarVenda, moverVenda } = await import("./acoes");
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
  it("esconde o desconto de quem não pode concedê-lo", () => {
    // A API recusaria de qualquer forma; esconder evita preencher para ser
    // negado depois de montar o pedido inteiro.
    const { rerender } = render(
      <FormularioDeVenda
        clientes={[{ id: "c", rotulo: "Cliente" }]}
        depositos={[]}
        filiais={[{ id: "f", rotulo: "001 — Matriz" }]}
        podeDarDesconto={false}
        acao={async () => ({ ok: true })}
      />,
    );
    expect(screen.queryByLabelText(/^Desconto/)).not.toBeInTheDocument();

    rerender(
      <FormularioDeVenda
        clientes={[{ id: "c", rotulo: "Cliente" }]}
        depositos={[]}
        filiais={[{ id: "f", rotulo: "001 — Matriz" }]}
        podeDarDesconto
        acao={async () => ({ ok: true })}
      />,
    );
    expect(screen.getAllByLabelText(/^Desconto/).length).toBeGreaterThan(0);
  });

  it("remover um item do meio remove AQUELE, e não desloca o que foi digitado", async () => {
    render(
      <FormularioDeVenda
        clientes={[{ id: "c", rotulo: "Cliente" }]}
        depositos={[]}
        filiais={[{ id: "f", rotulo: "001 — Matriz" }]}
        podeDarDesconto={false}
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

describe("o que o documento já tem continua na lista", () => {
  // Um `<select>` cujo `defaultValue` nao casa com opcao nenhuma aparece vazio,
  // e salvar trocaria o cliente ou tiraria o deposito sem ninguem pedir.
  function editar(parcial: Partial<VendaDetalhe>) {
    render(
      <FormularioDeVenda
        venda={detalhe(parcial)}
        clientes={[{ id: "outro", rotulo: "Outro Cliente" }]}
        depositos={[{ id: "ativo", rotulo: "LJ — Loja" }]}
        filiais={[{ id: "01a0-matriz", rotulo: "001 — Matriz" }]}
        podeDarDesconto={false}
        acao={async () => ({ ok: true })}
      />,
    );
  }

  it("o cliente fora dos 200 primeiros aparece, e escolhido", () => {
    editar({ customerId: "01a0-cliente", customerName: "Padaria Central" });
    const select = screen.getByLabelText(/^Cliente/) as HTMLSelectElement;
    expect(select.value).toBe("01a0-cliente");
    expect(select.selectedOptions[0]?.textContent).toBe("Padaria Central");
  });

  it("o depósito desativado depois do orçamento aparece, e escolhido", () => {
    editar({ warehouseId: "01a0-desativado" });
    const select = screen.getByLabelText(/^Depósito/) as HTMLSelectElement;
    expect(select.value).toBe("01a0-desativado");
    expect(select.selectedOptions[0]?.textContent).toMatch(/desativado ou removido/);
  });

  it("oferece o CPF/CNPJ como caminho para quem não está na lista", () => {
    editar({});
    expect(screen.getByLabelText(/CPF\/CNPJ do cliente/)).toBeInTheDocument();
  });
});

describe("o cliente fora da janela de 200", () => {
  it("resolve pelo documento EXATO, e a venda sai com o id resolvido", async () => {
    chamarApi.mockImplementation((caminho: string) => {
      if (caminho.startsWith("/registry/partners")) {
        return Promise.resolve({ ok: true, data: { items: [{ id: "achado" }] } });
      }
      if (caminho.startsWith("/registry/products")) {
        return Promise.resolve({
          ok: true,
          data: { items: [{ id: "01a0-p", sku: "ARR-005", barcode: null }] },
        });
      }
      return Promise.resolve({ ok: true, data: { id: "01a0-nova" } });
    });

    const dados = new FormData();
    dados.set("branchId", "01a0-matriz");
    dados.set("customerId", "");
    dados.set("customerDocument", "11.222.333/0001-81");
    dados.append("items.productCode", "ARR-005");
    dados.append("items.quantity", "1");

    await criarVenda({ ok: true }, dados);

    const busca = chamarApi.mock.calls.find((c) => String(c[0]).startsWith("/registry/partners"));
    expect(String(busca?.[0])).toMatch(/role=customer&document=11222333000181/);
    const criacao = chamarApi.mock.calls.find((c) => String(c[0]) === "/sales/orders");
    expect((criacao?.[1] as { body: { customerId: string } }).body.customerId).toBe("achado");
  });

  it("documento sem cadastro é recusado no campo do documento", async () => {
    chamarApi.mockImplementation((caminho: string) =>
      Promise.resolve(
        caminho.startsWith("/registry/products")
          ? { ok: true, data: { items: [{ id: "01a0-p", sku: "ARR-005", barcode: null }] } }
          : { ok: true, data: { items: [] } },
      ),
    );
    const dados = new FormData();
    dados.set("branchId", "01a0-matriz");
    dados.set("customerDocument", "99999999000199");
    dados.append("items.productCode", "ARR-005");
    dados.append("items.quantity", "1");

    const estado = await criarVenda({ ok: true }, dados);
    expect(estado.ok).toBe(false);
    expect(estado.campos?.customerDocument).toBe("Não encontrado.");
    expect(chamarApi.mock.calls.some((c) => String(c[0]) === "/sales/orders")).toBe(false);
  });

  it("sem lista e sem documento, pede o cliente", async () => {
    chamarApi.mockResolvedValue({
      ok: true,
      data: { items: [{ id: "01a0-p", sku: "ARR-005", barcode: null }] },
    });
    const dados = new FormData();
    dados.set("branchId", "01a0-matriz");
    dados.append("items.productCode", "ARR-005");
    dados.append("items.quantity", "1");

    const estado = await criarVenda({ ok: true }, dados);
    expect(estado.ok).toBe(false);
    expect(estado.mensagem).toMatch(/Escolha o cliente na lista, ou informe o CPF\/CNPJ/);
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
