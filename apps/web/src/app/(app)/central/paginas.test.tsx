import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { Sessao } from "../../../lib/sessao-servidor";
import type { Cobranca, Instalacao, Licenca, Plano } from "./tipos";

/**
 * As paginas da Central: o que cada uma pede a API, e o que ela esconde de
 * quem so consulta. Esconder nao protege - a API recusa -, mas a tela nao pode
 * oferecer o botao que vai dar erro.
 */

const chamarApi = vi.fn();
const sessaoAtual = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("../../../lib/sessao-servidor", () => ({
  exigirSessao: () => sessaoAtual(),
  pode: (sessao: Sessao, chave: string) => sessao.permissions.includes(chave),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/central",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { default: PainelPage } = await import("./page");
const { default: ClientesPage } = await import("./clientes/page");
const { default: ClientePage } = await import("./clientes/[id]/page");
const { default: InstalacaoPage } = await import("./instalacoes/[id]/page");
const { default: CobrancasPage } = await import("./cobrancas/page");
const { default: PlanosPage } = await import("./planos/page");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const TUDO = ["central.license.view", "central.license.manage", "central.license.issue"];
const sessao = (permissions: string[]): Sessao => ({
  userId: "u",
  email: "dono@loja",
  companyId: "c",
  branchId: null,
  role: "owner",
  branches: [],
  permissions,
});

const OK = (data: unknown) => ({ ok: true, data });
const RECUSA = (code: string) => ({
  ok: false,
  error: { code, message: "nao", details: [], traceId: "trace-1" },
});

const PLANO: Plano = {
  id: "p1",
  name: "Loja completa mensal",
  edition: "enterprise",
  billingModel: "subscription",
  modules: ["registry", "sales"],
  maxUsers: 5,
  maxBranches: null,
  maxCompanies: null,
  price: "99.900000",
  termMonths: 1,
  graceDays: 15,
  isActive: true,
  installationCount: 2,
};

const LICENCA: Licenca = {
  id: "l1",
  licenseId: "LIC-2026-1",
  edition: "enterprise",
  billingModel: "subscription",
  modules: ["registry"],
  validUntil: "2027-01-10T23:59:59.000Z",
  perpetualSince: null,
  maintenanceUntil: null,
  graceDays: 15,
  issuedAt: "2026-12-10T12:00:00.000Z",
  planName: "Loja completa mensal",
};

const MAQUINA: Instalacao = {
  id: "i1",
  code: "NXR-2XCW-5X10-2FDC",
  label: "Notebook da loja",
  planId: "p1",
  planName: "Loja completa mensal",
  isActive: true,
  situation: "expiring",
  lastLicense: LICENCA,
};

const COBRANCA: Cobranca = {
  id: "c1",
  clientId: "cl1",
  clientName: "Nova Luz",
  installationId: "i1",
  installationCode: MAQUINA.code,
  description: "Mensalidade",
  amount: "99.900000",
  dueDate: "2026-12-10",
  paidOn: null,
  paidAmount: null,
  paymentMethod: null,
  canceledAt: null,
  cancelReason: null,
  notes: null,
  status: "overdue",
};

/** Responde pela rota, como a API: cada pagina pede mais de uma coisa. */
function api(rotas: Record<string, unknown>) {
  chamarApi.mockImplementation(async (caminho: string) => {
    const chave = Object.keys(rotas).find((r) => caminho.startsWith(r));
    return chave ? rotas[chave] : RECUSA("NOT_FOUND");
  });
}

describe("painel", () => {
  it("mostra o que ha a receber e quem precisa de atencao", async () => {
    sessaoAtual.mockResolvedValue(sessao(TUDO));
    api({
      "/central/dashboard": OK({
        activeClients: 3,
        installations: {
          unlicensed: 1,
          perpetual: 1,
          active: 2,
          expiring: 1,
          grace: 0,
          expired: 0,
        },
        openAmount: "199.800000",
        overdueAmount: "99.900000",
        overdueCount: 1,
        receivedThisMonth: "0",
        attention: [{ ...MAQUINA, clientId: "cl1", clientName: "Nova Luz" }],
        overdueCharges: [COBRANCA],
      }),
    });
    render(await PainelPage());
    expect(screen.getByText(/R\$\s*199,80/)).toBeInTheDocument();
    expect(screen.getByText("1 cobrança")).toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "Nova Luz" }).map((a) => a.getAttribute("href")),
    ).toContain("/central/instalacoes/i1");
    expect(screen.getByRole("link", { name: "Novo cliente" })).toBeInTheDocument();
  });

  it("modulo desligado vira conversa, e nao tela quebrada", async () => {
    sessaoAtual.mockResolvedValue(sessao(TUDO));
    api({ "/central/dashboard": RECUSA("MODULE_NOT_ACTIVE") });
    render(await PainelPage());
    expect(screen.getByText(/Módulos/)).toBeInTheDocument();
  });
});

describe("clientes", () => {
  it("lista, busca e avisa quando a lista foi cortada", async () => {
    sessaoAtual.mockResolvedValue(sessao(["central.license.view"]));
    api({
      "/central/clients": OK({
        truncated: true,
        items: [
          {
            id: "cl1",
            name: "Nova Luz",
            document: "28.877.451/0001-20",
            phone: null,
            isActive: true,
            installationCount: 1,
            openAmount: "99.9",
            overdueAmount: "99.9",
          },
        ],
      }),
    });
    render(await ClientesPage({ searchParams: Promise.resolve({ q: "luz", inativos: "1" }) }));
    expect(chamarApi.mock.calls[0]![0]).toBe("/central/clients?search=luz&includeInactive=true");
    expect(screen.getByText(/primeiros 500/)).toBeInTheDocument();
    expect(screen.getByText(/Vencido/)).toBeInTheDocument();
    // So consulta: nada de cadastrar.
    expect(screen.queryByText("Novo cliente")).toBeNull();
  });

  it("busca sem resultado diz o que buscou", async () => {
    sessaoAtual.mockResolvedValue(sessao(TUDO));
    api({ "/central/clients": OK({ truncated: false, items: [] }) });
    render(await ClientesPage({ searchParams: Promise.resolve({ q: "zzz" }) }));
    expect(screen.getByText('Nenhum cliente com "zzz".')).toBeInTheDocument();
  });

  it("a ficha mostra computadores e cobrancas", async () => {
    sessaoAtual.mockResolvedValue(sessao(TUDO));
    api({
      "/central/clients/": OK({
        id: "cl1",
        name: "Nova Luz",
        document: "28.877.451/0001-20",
        phone: "11 9999",
        email: null,
        notes: null,
        isActive: true,
        installations: [MAQUINA],
        charges: [COBRANCA],
      }),
      "/central/plans": OK([PLANO]),
    });
    render(await ClientePage({ params: Promise.resolve({ id: "cl1" }) }));
    expect(screen.getByRole("heading", { name: /Nova Luz/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: MAQUINA.code })).toBeInTheDocument();
    expect(screen.getByText("Vence em breve")).toBeInTheDocument();
    expect(screen.getByText("Nova cobrança")).toBeInTheDocument();
  });

  it("ficha inexistente mostra a recusa", async () => {
    sessaoAtual.mockResolvedValue(sessao(TUDO));
    api({ "/central/plans": OK([]) });
    render(await ClientePage({ params: Promise.resolve({ id: "x" }) }));
    expect(screen.getByText(/trace-1/)).toBeInTheDocument();
  });
});

describe("computador", () => {
  const detalhe = {
    ...MAQUINA,
    notes: null,
    client: { id: "cl1", name: "Nova Luz", document: "28.877.451/0001-20" },
    licenses: [LICENCA],
    charges: [],
  };

  it("o dono ve o painel de emitir; quem so gerencia, nao", async () => {
    api({
      "/central/installations/": OK(detalhe),
      "/central/plans": OK([PLANO]),
      "/central/modules": OK([{ id: "registry", name: "Cadastros" }]),
    });
    sessaoAtual.mockResolvedValue(sessao(TUDO));
    render(await InstalacaoPage({ params: Promise.resolve({ id: "i1" }) }));
    expect(screen.getByRole("heading", { name: "Emitir licença" })).toBeInTheDocument();
    expect(screen.getByText("(a mais recente)")).toBeInTheDocument();
    cleanup();

    sessaoAtual.mockResolvedValue(sessao(["central.license.view", "central.license.manage"]));
    render(await InstalacaoPage({ params: Promise.resolve({ id: "i1" }) }));
    expect(screen.queryByRole("heading", { name: "Emitir licença" })).toBeNull();
  });

  it("computador desativado nao recebe licenca nova", async () => {
    api({
      "/central/installations/": OK({ ...detalhe, isActive: false }),
      "/central/plans": OK([PLANO]),
      "/central/modules": OK([]),
    });
    sessaoAtual.mockResolvedValue(sessao(TUDO));
    render(await InstalacaoPage({ params: Promise.resolve({ id: "i1" }) }));
    expect(screen.queryByRole("heading", { name: "Emitir licença" })).toBeNull();
  });
});

describe("cobrancas e planos", () => {
  it("o filtro vai para a API, e filtro desconhecido vira 'todas'", async () => {
    sessaoAtual.mockResolvedValue(sessao(TUDO));
    api({ "/central/charges": OK([COBRANCA]) });
    render(await CobrancasPage({ searchParams: Promise.resolve({ situacao: "overdue" }) }));
    expect(chamarApi.mock.calls[0]![0]).toBe("/central/charges?status=overdue");
    cleanup();
    chamarApi.mockClear();
    render(await CobrancasPage({ searchParams: Promise.resolve({ situacao: "lixo" }) }));
    expect(chamarApi.mock.calls[0]![0]).toBe("/central/charges");
  });

  it("planos mostram preco, prazo e modulos pelo nome", async () => {
    sessaoAtual.mockResolvedValue(sessao(TUDO));
    api({
      "/central/plans": OK([PLANO, { ...PLANO, id: "p2", isActive: false, name: "Antigo" }]),
      "/central/modules": OK([
        { id: "registry", name: "Cadastros" },
        { id: "sales", name: "Vendas" },
      ]),
    });
    render(await PlanosPage());
    expect(screen.getAllByText(/Cadastros, Vendas/).length).toBeGreaterThan(0);
    expect(screen.getByText("fora de venda")).toBeInTheDocument();
    expect(screen.getAllByText(/cada pagamento cobre 1 mês/).length).toBeGreaterThan(0);
  });

  it("sem acesso aos planos mostra a recusa", async () => {
    sessaoAtual.mockResolvedValue(sessao([]));
    api({ "/central/plans": RECUSA("PERMISSION_DENIED"), "/central/modules": OK([]) });
    render(await PlanosPage());
    expect(screen.getByText(/permissão/)).toBeInTheDocument();
  });
});
