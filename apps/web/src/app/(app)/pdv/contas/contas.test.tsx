import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Sessao } from "../../../../lib/sessao-servidor";

/**
 * As telas de Contas de clientes: a lista diz quem deve e quem tem credito, e
 * a conta mostra o extrato e os dois formularios de quem administra.
 */

const chamarApi = vi.fn();

vi.mock("../../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("../../../../lib/sessao-servidor", () => ({
  exigirSessao: async (): Promise<Sessao> => ({
    userId: "u",
    email: "dono@loja",
    companyId: "c",
    branchId: null,
    role: "owner",
    branches: [],
    permissions: ["pos.account.manage"],
  }),
  pode: () => true,
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/pdv/contas",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { default: ContasPage } = await import("./page");
const { default: ContaPage } = await import("./[customerId]/page");
const { AbrirConta } = await import("./abrir");

afterEach(() => {
  cleanup();
  chamarApi.mockReset();
});

const OK = (data: unknown) => ({ ok: true, data });
const EMPRESA = OK({ baseCurrency: "BRL" });
const conta = (nome: string, saldo: string, limite = "0") => ({
  customerId: `id-${nome}`,
  nome,
  saldo,
  limite,
  creditoDisponivel: "0",
  crediarioDisponivel: limite,
});

function responder(rotas: Record<string, unknown>) {
  chamarApi.mockImplementation(async (caminho: string) => rotas[caminho] ?? EMPRESA);
}

describe("a lista de contas", () => {
  it("soma o que os clientes devem e o crédito que têm", async () => {
    responder({
      "/pos/accounts": OK([conta("Ana", "-30", "50"), conta("Bia", "12"), conta("Caio", "0")]),
    });
    render(await ContasPage());
    expect(screen.getByText("A receber no crediário").nextSibling).toHaveTextContent("30,00");
    expect(screen.getByText("Crédito na loja dos clientes").nextSibling).toHaveTextContent("12,00");
    expect(screen.getByRole("link", { name: "Ana" })).toHaveAttribute("href", "/pdv/contas/id-Ana");
    expect(screen.getByText(/deve R\$\s?30,00/)).toBeInTheDocument();
    expect(screen.getAllByText("não liberado")).toHaveLength(2);
  });

  it("sem contas diz de onde a primeira vem; sem permissão, recusa", async () => {
    responder({ "/pos/accounts": OK([]) });
    render(await ContasPage());
    expect(screen.getByText(/primeira aparece com a primeira troca/)).toBeInTheDocument();
    cleanup();

    responder({
      "/pos/accounts": {
        ok: false,
        error: { code: "PERMISSION_DENIED", message: "sem permissão", details: [] },
      },
    });
    render(await ContasPage());
    expect(screen.queryByText("A receber no crediário")).not.toBeInTheDocument();
  });
});

describe("a conta de um cliente", () => {
  it("mostra o saldo em frase, o limite e o extrato com sinal", async () => {
    responder({
      "/pos/accounts/c1": OK(conta("Ana", "-30", "50")),
      "/pos/accounts/c1/entries": OK([
        {
          id: "l1",
          kind: "account_sale",
          amount: "-30",
          method: null,
          reason: null,
          occurredAt: "2026-12-22T15:00:00Z",
        },
        {
          id: "l2",
          kind: "receipt",
          amount: "10",
          method: "pix",
          reason: null,
          occurredAt: "2026-12-22T16:00:00Z",
        },
      ]),
    });
    render(await ContaPage({ params: Promise.resolve({ customerId: "c1" }) }));
    expect(screen.getByRole("heading", { name: "Ana" })).toBeInTheDocument();
    expect(screen.getByText(/deve R\$\s?30,00 no crediário/)).toBeInTheDocument();
    expect(screen.getByText("Compra no crediário")).toBeInTheDocument();
    expect(screen.getByText("Pagamento do crediário (Pix)")).toBeInTheDocument();
    expect(screen.getByLabelText(/Pode dever até/)).toHaveValue("50");
    expect(screen.getByRole("button", { name: "Registrar acerto" })).toBeInTheDocument();
  });

  it("sem crediário diz que o caixa não oferece; extrato vazio diz que não há lançamento", async () => {
    responder({
      "/pos/accounts/c1": OK(conta("Bia", "0")),
      "/pos/accounts/c1/entries": OK([]),
    });
    render(await ContaPage({ params: Promise.resolve({ customerId: "c1" }) }));
    expect(screen.getByText(/Crediário não liberado/)).toBeInTheDocument();
    expect(screen.getByText("Nenhum lançamento.")).toBeInTheDocument();
  });

  it("cliente de outra empresa: recusa sem mostrar nada", async () => {
    responder({
      "/pos/accounts/c1": {
        ok: false,
        error: { code: "NOT_FOUND", message: "Cliente não encontrado nesta empresa.", details: [] },
      },
      "/pos/accounts/c1/entries": OK([]),
    });
    render(await ContaPage({ params: Promise.resolve({ customerId: "c1" }) }));
    expect(screen.queryByText("Extrato")).not.toBeInTheDocument();
  });
});

describe("abrir a conta de um cliente", () => {
  it("busca e leva à conta; sem resultado, pede para refinar; erro aparece", async () => {
    const usuario = userEvent.setup();
    const buscar = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        clientes: [{ id: "c9", nome: "Dona Cleusa", documento: null }],
      })
      .mockResolvedValueOnce({ ok: true, clientes: [] })
      .mockResolvedValueOnce({ ok: false, mensagem: "sem acesso ao cadastro" });
    render(<AbrirConta buscarClientes={buscar} />);
    const campo = screen.getByLabelText("Nome, CPF ou telefone");
    await usuario.type(campo, "Cle{Enter}");
    expect(await screen.findByRole("link", { name: "Dona Cleusa" })).toHaveAttribute(
      "href",
      "/pdv/contas/c9",
    );
    await usuario.type(campo, "x{Enter}");
    expect(await screen.findByText(/Tente parte do nome/)).toBeInTheDocument();
    await usuario.type(campo, "y{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("sem acesso ao cadastro");
  });
});
