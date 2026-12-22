import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Sessao } from "../../../../lib/sessao-servidor";

/**
 * O orcamento rapido e a folha de impressao: o que vai para o cliente pelo
 * WhatsApp precisa dizer o que o caixa vai cobrar - e nao prometer mais.
 */

const chamarApi = vi.fn();
const redirect = vi.fn();
const sessaoAtual = vi.fn();

vi.mock("../../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("../../../../lib/sessao-servidor", () => ({
  exigirSessao: () => sessaoAtual(),
  pode: (sessao: Sessao, chave: string) => sessao.permissions.includes(chave),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (...a: unknown[]) => redirect(...a),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/vendas",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { consultarItem, criarOrcamentoRapido } = await import("./acoes");
const { OrcamentoRapido } = await import("./formulario");
const { default: OrcamentoRapidoPage } = await import("./page");
const { default: ImprimirPage } = await import("../[orderId]/imprimir/page");
const { numeroDoWhatsApp, totalComDescontoDePagamento, validadeDe } =
  await import("../[orderId]/imprimir/folha");

afterEach(() => {
  cleanup();
  chamarApi.mockReset();
  redirect.mockReset();
  sessaoAtual.mockReset();
});

const sessao = (permissions: string[], branchId: string | null = null): Sessao => ({
  userId: "u",
  email: "dono@loja",
  companyId: "c",
  branchId,
  role: "owner",
  branches: [],
  permissions,
});
const OK = (data: unknown) => ({ ok: true, data });
const RECUSA = { ok: false, error: { code: "BAD_REQUEST", message: "recusado", details: [] } };
const VELA = {
  id: "p1",
  sku: "VELA-7",
  barcode: "789",
  name: "Vela 7 dias",
  unitCode: "UN",
  salePrice: "10.00",
  isActive: true,
};

describe("as contas da folha", () => {
  it("valida sete dias, e o WhatsApp só com número em que se confia", () => {
    expect(validadeDe("2026-12-01T12:00:00Z").toISOString().slice(0, 10)).toBe("2026-12-08");
    expect(numeroDoWhatsApp("(11) 98765-4321")).toBe("5511987654321");
    expect(numeroDoWhatsApp("+55 11 3333-0000")).toBe("551133330000");
    expect(numeroDoWhatsApp("123")).toBeNull();
    expect(numeroDoWhatsApp(null)).toBeNull();
  });

  it("o desconto de pagamento arredonda contra a promessa", () => {
    expect(totalComDescontoDePagamento("100.00", "10")).toBe("90.00");
    // 10% de 0,15 = 0,015: o desconto fica em 0,01, e nao em 0,02.
    expect(totalComDescontoDePagamento("0.15", "10")).toBe("0.14");
  });
});

describe("as ações do orçamento rápido", () => {
  it("acha o produto só pelo código exato", async () => {
    chamarApi.mockResolvedValueOnce(OK({ items: [VELA, { ...VELA, id: "p2", sku: "VELA-70" }] }));
    expect(await consultarItem("vela-7")).toEqual({
      ok: true,
      produto: { id: "p1", sku: "VELA-7", name: "Vela 7 dias", unitCode: "UN", salePrice: "10.00" },
    });
    chamarApi.mockResolvedValueOnce(OK({ items: [{ ...VELA, sku: "VELA-70" }] }));
    expect(await consultarItem("VELA-7")).toMatchObject({ ok: false });
    chamarApi.mockResolvedValueOnce(OK({ items: [VELA, { ...VELA, id: "p3", sku: "OUTRO" }] }));
    expect(await consultarItem("789")).toMatchObject({ ok: false, mensagem: /Mais de um/ });
    expect(await consultarItem("  ")).toMatchObject({ ok: false });
    chamarApi.mockResolvedValueOnce(RECUSA);
    expect(await consultarItem("X")).toEqual({ ok: false, mensagem: "recusado" });
  });

  it("cliente novo entra com nome e telefone, e o orçamento vai para a folha", async () => {
    sessaoAtual.mockResolvedValue(sessao([], null));
    chamarApi.mockImplementation(async (caminho: string) => {
      if (caminho === "/companies/current/branches")
        return OK([{ id: "b1", isActive: true, isHeadquarters: true }]);
      if (caminho === "/registry/partners") return OK({ id: "novo" });
      if (caminho === "/sales/orders") return OK({ id: "o1" });
      return RECUSA;
    });
    await criarOrcamentoRapido({
      cliente: { nome: "Dona Cleusa", telefone: "(11) 98765-4321" },
      itens: [{ productId: "p1", quantity: "2" }],
      observacao: " entregar sábado ",
    });
    expect(chamarApi).toHaveBeenCalledWith("/registry/partners", {
      method: "POST",
      body: {
        roles: ["customer"],
        personType: "individual",
        legalName: "Dona Cleusa",
        phone: "(11) 98765-4321",
      },
    });
    expect(chamarApi).toHaveBeenCalledWith("/sales/orders", {
      method: "POST",
      body: {
        branchId: "b1",
        customerId: "novo",
        items: [{ productId: "p1", quantity: "2" }],
        notes: "entregar sábado",
      },
    });
    expect(redirect).toHaveBeenCalledWith("/vendas/o1/imprimir");
  });

  it("recusa sem itens, sem nome, sem telefone; e repassa a recusa da API", async () => {
    sessaoAtual.mockResolvedValue(sessao([], "b9"));
    expect(await criarOrcamentoRapido({ cliente: { id: "c1" }, itens: [] })).toMatchObject({
      ok: false,
    });
    const item = [{ productId: "p1", quantity: "1" }];
    expect(
      await criarOrcamentoRapido({ cliente: { nome: "A", telefone: "11987654321" }, itens: item }),
    ).toMatchObject({ mensagem: /nome/ });
    expect(
      await criarOrcamentoRapido({ cliente: { nome: "Ana", telefone: "123" }, itens: item }),
    ).toMatchObject({ mensagem: /telefone/ });
    chamarApi.mockResolvedValue(RECUSA);
    expect(await criarOrcamentoRapido({ cliente: { id: "c1" }, itens: item })).toEqual({
      ok: false,
      mensagem: "recusado",
    });
    expect(chamarApi).toHaveBeenCalledWith("/sales/orders", {
      method: "POST",
      body: { branchId: "b9", customerId: "c1", items: item },
    });
  });

  it("sem filial ativa, diz que não há onde emitir", async () => {
    sessaoAtual.mockResolvedValue(sessao([], null));
    chamarApi.mockResolvedValueOnce(OK([{ id: "b1", isActive: false, isHeadquarters: true }]));
    expect(
      await criarOrcamentoRapido({
        cliente: { id: "c" },
        itens: [{ productId: "p", quantity: "1" }],
      }),
    ).toMatchObject({ mensagem: /Nenhuma filial ativa/ });
  });
});

describe("a tela do orçamento rápido", () => {
  it("monta o orçamento: cliente novo, produto bipado duas vezes soma, e gera", async () => {
    const usuario = userEvent.setup();
    const criar = vi.fn(async () => ({ ok: false as const, mensagem: "limite de desconto" }));
    render(
      <OrcamentoRapido
        moeda="BRL"
        buscarClientes={vi.fn()}
        consultarItem={async (codigo) =>
          codigo === "VELA-7"
            ? { ok: true, produto: { ...VELA } }
            : { ok: false, mensagem: `Nenhum produto com o código "${codigo}".` }
        }
        criar={criar}
      />,
    );
    const gerar = screen.getByRole("button", { name: "Gerar orçamento" });
    expect(gerar).toBeDisabled();
    await usuario.type(screen.getByLabelText("Nome"), "Dona Cleusa");
    await usuario.type(screen.getByLabelText("Telefone (WhatsApp)"), "11987654321");
    const codigo = screen.getByLabelText("Código do produto");
    await usuario.type(codigo, "VELA-7{Enter}");
    await screen.findByText("Vela 7 dias");
    await usuario.type(codigo, "VELA-7{Enter}");
    await screen.findByDisplayValue("2");
    expect(screen.getByLabelText("Total do orçamento")).toHaveTextContent("20,00");
    await usuario.type(codigo, "NADA{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Nenhum produto/);
    await usuario.click(gerar);
    expect(criar).toHaveBeenCalledWith({
      cliente: { nome: "Dona Cleusa", telefone: "11987654321" },
      itens: [{ productId: "p1", quantity: "2" }],
    });
    expect(await screen.findByText("limite de desconto")).toBeInTheDocument();
  });

  it("cliente já cadastrado: busca e escolhe", async () => {
    const usuario = userEvent.setup();
    const criar = vi.fn(async () => ({ ok: false as const, mensagem: "x" }));
    render(
      <OrcamentoRapido
        moeda="BRL"
        buscarClientes={async () => ({
          ok: true,
          clientes: [{ id: "c1", nome: "Maria", documento: null }],
        })}
        consultarItem={async () => ({ ok: true, produto: { ...VELA } })}
        criar={criar}
      />,
    );
    await usuario.click(screen.getByLabelText("Já é cliente"));
    await usuario.type(screen.getByLabelText("Nome, CPF ou telefone"), "Mar{Enter}");
    await usuario.click(await screen.findByRole("button", { name: "Maria" }));
    await usuario.type(screen.getByLabelText("Código do produto"), "VELA-7{Enter}");
    await screen.findByText("Vela 7 dias");
    await usuario.click(screen.getByRole("button", { name: "Gerar orçamento" }));
    expect(criar).toHaveBeenCalledWith({
      cliente: { id: "c1" },
      itens: [{ productId: "p1", quantity: "1" }],
    });
  });

  it("a página exige permissão de criar orçamento", async () => {
    sessaoAtual.mockResolvedValue(sessao([]));
    chamarApi.mockResolvedValue(OK({ baseCurrency: "BRL" }));
    render(await OrcamentoRapidoPage());
    expect(screen.queryByRole("button", { name: "Gerar orçamento" })).not.toBeInTheDocument();
    cleanup();
    sessaoAtual.mockResolvedValue(sessao(["sales.order.create"]));
    render(await OrcamentoRapidoPage());
    expect(screen.getByRole("button", { name: "Gerar orçamento" })).toBeInTheDocument();
  });
});

describe("a folha de impressão", () => {
  const VENDA = {
    id: "o1",
    quoteNumber: "ORC-000012",
    orderNumber: null,
    customerId: "c1",
    customerName: "Dona Cleusa",
    status: "quote",
    total: "20.000000",
    issuedAt: "2026-12-01T12:00:00Z",
    branchId: "b1",
    discount: "0.000000",
    notes: "entregar sábado",
    items: [
      {
        id: "i1",
        productId: "p1",
        description: "Vela 7 dias",
        unitCode: "UN",
        quantity: "2.000000",
        unitPrice: "10.000000",
        discount: "0.000000",
        total: "20.000000",
      },
    ],
  };

  function rotas(extra: Record<string, unknown> = {}) {
    const mapa: Record<string, unknown> = {
      "/sales/orders/o1": OK(VENDA),
      "/companies/current": OK({
        baseCurrency: "BRL",
        legalName: "Nova Luz Ltda",
        tradeName: "Nova Luz no Horizonte",
        document: "28877451000120",
      }),
      "/companies/current/branches": OK([
        {
          id: "b1",
          street: "Rua das Flores",
          number: "10",
          district: "Centro",
          city: "São Paulo",
          state: "SP",
          phone: "(11) 4000-0000",
        },
      ]),
      "/registry/partners/c1": OK({ legalName: "Dona Cleusa", phone: "(11) 98765-4321" }),
      "/sales/discount-policy/me": OK({
        paymentDiscountPercent: "10.0000",
        paymentDiscountMethods: ["pix", "cash"],
      }),
      ...extra,
    };
    chamarApi.mockImplementation(async (caminho: string) => mapa[caminho] ?? RECUSA);
  }

  it("traz a loja, o cliente, os itens, a validade, as formas e o WhatsApp", async () => {
    sessaoAtual.mockResolvedValue(sessao([]));
    rotas();
    render(await ImprimirPage({ params: Promise.resolve({ orderId: "o1" }) }));
    const folha = screen.getByRole("article", { name: "Orçamento ORC-000012" });
    expect(folha).toHaveTextContent("Nova Luz no Horizonte");
    expect(folha).toHaveTextContent("CNPJ 28.877.451/0001-20");
    expect(folha).toHaveTextContent("Rua das Flores, 10 · Centro · São Paulo/SP");
    expect(folha).toHaveTextContent("Válido até 08/12/2026");
    expect(folha).toHaveTextContent(/No Pix ou Dinheiro: 10% de desconto — cerca de R\$\s?18,00/);
    expect(folha).toHaveTextContent("entregar sábado");
    const zap = screen.getByRole("link", { name: "Enviar pelo WhatsApp" });
    expect(zap.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/5511987654321\?text=/);
    expect(decodeURIComponent(zap.getAttribute("href")!)).toContain("Total: R$");
  });

  it("orçamento com desconto combinado não promete o desconto do Pix; sem telefone, sem WhatsApp", async () => {
    sessaoAtual.mockResolvedValue(sessao([]));
    rotas({
      "/sales/orders/o1": OK({ ...VENDA, discount: "2.000000", status: "cancelled" }),
      "/registry/partners/c1": OK({ legalName: "Dona Cleusa", phone: null }),
    });
    render(await ImprimirPage({ params: Promise.resolve({ orderId: "o1" }) }));
    expect(screen.queryByText(/cerca de/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Enviar pelo WhatsApp" })).not.toBeInTheDocument();
    expect(screen.getByText(/não está mais em aberto/)).toBeInTheDocument();
  });

  it("orçamento de outra empresa: recusa", async () => {
    sessaoAtual.mockResolvedValue(sessao([]));
    chamarApi.mockResolvedValue(RECUSA);
    render(await ImprimirPage({ params: Promise.resolve({ orderId: "o1" }) }));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });
});
