import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { BranchSummary, CompanySummary } from "@nexora/contracts";
import type { Sessao } from "../../../lib/sessao-servidor";
import { ESTADO_INICIAL } from "../../../lib/formulario";

/**
 * Tela de empresa e filiais.
 *
 * O que estes casos protegem: dois campos que NAO podem ser editados depois de
 * criados - o documento da empresa e o codigo da filial -, e a separacao entre
 * quem administra a empresa e quem apenas a consulta.
 */

const chamarApi = vi.fn();
const sessaoAtual = vi.fn();
const naoEncontrado = vi.fn(() => {
  throw new Error("notFound");
});

// So `chamarApi` e dublado: `falha` traduz o envelope de erro da API para o
// formulario, e reimplementa-la aqui testaria a copia, nao o codigo.
vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("../../../lib/sessao-servidor", () => ({
  exigirSessao: () => sessaoAtual(),
  pode: (sessao: Sessao, chave: string) => sessao.permissions.includes(chave),
}));
const redirecionou = vi.fn();
vi.mock("next/navigation", () => ({
  notFound: () => naoEncontrado(),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/empresa",
  useSearchParams: () => new URLSearchParams(),
  // O `redirect` de verdade lanca uma excecao de controle do Next, que aqui
  // pararia o caso antes das asserticoes. O dublê registra o destino.
  redirect: (destino: string) => redirecionou(destino),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { default: EmpresaPage } = await import("./page");
const { default: NovaFilialPage } = await import("./filiais/nova/page");
const { DadosDaEmpresa } = await import("./dados");
const { FormularioDeFilial } = await import("./formulario-de-filial");
const { atualizarEmpresa } = await import("./acoes");

const empresa: CompanySummary = {
  id: "c1",
  legalName: "Comercio Exemplo LTDA",
  tradeName: "Exemplo",
  document: "12345678000190",
  baseCurrency: "BRL",
  isActive: true,
};

const filiais: readonly BranchSummary[] = [
  { id: "f1", code: "001", name: "Matriz", document: null, isHeadquarters: true, isActive: true },
  {
    id: "f2",
    code: "002",
    name: "Loja Centro",
    document: null,
    isHeadquarters: false,
    isActive: false,
  },
];

const sessao = (permissions: readonly string[]): Sessao => ({
  userId: "u1",
  email: "ana@exemplo.com.br",
  companyId: "c1",
  branchId: null,
  role: "admin",
  branches: [],
  permissions,
});

function respondendo(mapa: Record<string, unknown>) {
  chamarApi.mockImplementation((caminho: string) => {
    const rota = Object.keys(mapa).find((k) => caminho.startsWith(k));
    if (!rota) {
      return Promise.resolve({
        ok: false,
        status: 403,
        error: { code: "PERMISSION_DENIED", message: "negado", details: [], traceId: "t-9" },
      });
    }
    return Promise.resolve({ ok: true, data: mapa[rota] });
  });
}

const tudoRespondendo = () =>
  respondendo({
    "/companies/current/branches": filiais,
    "/companies/current": empresa,
    "/companies/seats": {
      companies: { used: 1, limit: 3 },
      branches: { used: 2, limit: 5 },
    },
  });

beforeEach(() => {
  chamarApi.mockReset();
  sessaoAtual.mockReset();
  naoEncontrado.mockClear();
});
afterEach(cleanup);

describe("dados da empresa", () => {
  it("quem só consulta ve os dados, e não um formulario", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.company.view"]));
    tudoRespondendo();

    render(await EmpresaPage());
    expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull();
    // Consultar continua util: o documento e a moeda sao o que se vem conferir.
    expect(screen.getByText("12.345.678/0001-90")).toBeTruthy();
  });

  it("quem administra edita, mas nunca o documento", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.company.view", "core.company.manage"]));
    tudoRespondendo();

    render(await EmpresaPage());
    expect(screen.getByRole("button", { name: "Salvar" })).toBeTruthy();
    // Trocar o CNPJ de uma empresa que ja emitiu documento nao e correcao de
    // cadastro: e outra empresa, e a nota de ontem passaria a apontar para
    // alguem que nao a emitiu.
    expect((screen.getByLabelText(/CNPJ/) as HTMLInputElement).disabled).toBe(true);
  });

  it("formata o documento para leitura, sem alterar o que foi gravado", () => {
    render(
      <DadosDaEmpresa empresa={empresa} acao={vi.fn(async () => ESTADO_INICIAL)} somenteLeitura />,
    );
    // O banco guarda só digitos - `12.345.678/0001-90` e `12345678000190`
    // gravados como coisas diferentes cadastrariam a empresa duas vezes.
    expect(screen.getByText("12.345.678/0001-90")).toBeTruthy();
  });

  it("apagar o nome fantasia manda `null`, e não string vazia", async () => {
    // No banco a ausencia de nome fantasia e nula; "" apareceria como um nome
    // em branco na tela e no relatorio.
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("legalName", "Comercio Exemplo LTDA");
    dados.set("tradeName", "   ");
    dados.set("baseCurrency", "BRL");

    await atualizarEmpresa(ESTADO_INICIAL, dados);

    const corpo = chamarApi.mock.calls[0]?.[1] as { body: { tradeName: unknown } };
    expect(corpo.body.tradeName).toBeNull();
  });

  it("recusa moeda fora do ISO 4217 sem ir até a API", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("legalName", "Comercio Exemplo LTDA");
    dados.set("baseCurrency", "reais");

    const estado = await atualizarEmpresa(ESTADO_INICIAL, dados);

    // A validacao local nao substitui a do backend - a API e publica e e a
    // regra dela que vale -, mas evita a ida a rede para receber a mesma
    // recusa, e diz em QUAL campo.
    expect(estado.ok).toBe(false);
    expect(estado.campos?.baseCurrency).toBeTruthy();
    expect(chamarApi).not.toHaveBeenCalled();
  });
});

describe("exportação dos dados", () => {
  it("oferece a exportação a quem tem o direito", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.company.view", "core.data.export"]));
    tudoRespondendo();

    render(await EmpresaPage());
    const link = screen.getByRole("link", { name: /Exportar todos os dados/ });
    expect(link.getAttribute("href")).toBe("/empresa/exportar");
    // A frase importa: e a garantia de que os dados sao do cliente, e ela vale
    // com a licenca vencida.
    expect(screen.getByText(/qualquer estado da licença/i)).toBeTruthy();
  });

  it("não oferece a quem não tem o direito", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.company.view"]));
    tudoRespondendo();

    render(await EmpresaPage());
    // E a base inteira num arquivo, inclusive o que este papel nao alcanca
    // pela tela. O guard da rota e quem recusa; isto so decide o que aparece.
    expect(screen.queryByRole("link", { name: /Exportar todos os dados/ })).toBeNull();
  });
});

describe("filiais", () => {
  it("marca a matriz e mostra a situação por texto", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.company.view"]));
    tudoRespondendo();

    render(await EmpresaPage());
    const tabela = screen.getByRole("table");
    expect(tabela.textContent).toContain("Matriz");
    expect(tabela.textContent).toContain("Inativa");
  });

  it("inclui as inativas na consulta: filial desligada continua existindo", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.company.view"]));
    tudoRespondendo();

    await EmpresaPage();
    const chamadas = chamarApi.mock.calls.map(String);
    expect(chamadas.some((c) => c.includes("/branches?includeInactive=true"))).toBe(true);
  });

  it("o código não muda na edicao", () => {
    render(<FormularioDeFilial acao={vi.fn(async () => ESTADO_INICIAL)} filial={filiais[1]!} />);
    // A numeracao de documento e sem lacuna por exigencia fiscal; trocar o
    // codigo quebraria a sequencia ja emitida.
    expect((screen.getByLabelText(/Código/) as HTMLInputElement).disabled).toBe(true);
  });

  it("o código e obrigatório na criação", () => {
    render(<FormularioDeFilial acao={vi.fn(async () => ESTADO_INICIAL)} />);
    const codigo = screen.getByLabelText(/Código/) as HTMLInputElement;
    expect(codigo.disabled).toBe(false);
    expect(codigo.required).toBe(true);
  });

  it("a tela de nova filial não existe para quem não administra", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.company.view"]));
    await expect(NovaFilialPage()).rejects.toThrow("notFound");
  });

  it("avisa o teto de filiais da licença, contado NESTA empresa", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.company.view"]));
    respondendo({
      "/companies/current/branches": filiais,
      "/companies/current": empresa,
      "/companies/seats": {
        companies: { used: 1, limit: 3 },
        branches: { used: 5, limit: 5 },
      },
    });

    render(await EmpresaPage());
    expect(screen.getByText(/teto atingido/i)).toBeTruthy();
  });
});

describe("depois de criar a filial", () => {
  it("volta para a empresa, onde a filial nova aparece", async () => {
    // Ficar no formulario com os campos limpos le como "nao salvou", e o
    // operador cadastra a mesma filial de novo - com o codigo ja em uso.
    const { criarFilial } = await import("./acoes");
    redirecionou.mockClear();
    chamarApi.mockResolvedValue({ ok: true, data: { id: "f-nova" } });

    const dados = new FormData();
    dados.set("code", "002");
    dados.set("name", "Filial Centro");

    await criarFilial({ ok: true }, dados);

    expect(redirecionou).toHaveBeenCalledWith("/empresa");
  });
});
