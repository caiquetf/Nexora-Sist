import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { Sessao } from "../../../lib/sessao-servidor";

/**
 * As paginas de servidor da tela de usuarios.
 *
 * Sao elas que decidem o que a tela oferece e o que ela esconde. Nao protegem
 * nada - o guard de cada rota da API e quem recusa -, mas oferecer o que a API
 * vai negar deixa a pessoa clicando em algo que nunca funciona.
 */

const chamarApi = vi.fn();
const sessaoAtual = vi.fn();
const naoEncontrado = vi.fn(() => {
  throw new Error("notFound");
});

vi.mock("../../../lib/acoes", () => ({ chamarApi: (...a: unknown[]) => chamarApi(...a) }));
vi.mock("../../../lib/sessao-servidor", () => ({
  exigirSessao: () => sessaoAtual(),
  pode: (sessao: Sessao, chave: string) => sessao.permissions.includes(chave),
}));
vi.mock("next/navigation", () => ({
  notFound: () => naoEncontrado(),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/usuarios",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { default: UsuariosPage } = await import("./page");
const { default: NovoUsuarioPage } = await import("./novo/page");
const { default: EditarUsuarioPage } = await import("./[userId]/page");

const sessao = (permissions: readonly string[]): Sessao => ({
  userId: "u1",
  email: "ana@exemplo.com.br",
  companyId: "c1",
  branchId: null,
  role: "admin",
  branches: [],
  permissions,
});

const paginaVazia = { items: [], total: 0, page: 1, pageSize: 25 };

beforeEach(() => {
  chamarApi.mockReset();
  sessaoAtual.mockReset();
  naoEncontrado.mockClear();
});
afterEach(cleanup);

/** Responde por rota, para os casos em que uma passa e a outra e negada. */
function respondendo(mapa: Record<string, unknown>, negadas: Record<string, string> = {}) {
  chamarApi.mockImplementation((caminho: string) => {
    const chave = Object.keys(negadas).find((k) => caminho.startsWith(k));
    if (chave) {
      return Promise.resolve({
        ok: false,
        status: 403,
        error: { code: negadas[chave], message: "negado", details: [], traceId: "t-1" },
      });
    }
    const rota = Object.keys(mapa).find((k) => caminho.startsWith(k));
    return Promise.resolve({ ok: true, data: rota ? mapa[rota] : null });
  });
}

describe("listagem de usuários", () => {
  it("explica a recusa em vez de mostrar tela quebrada", async () => {
    sessaoAtual.mockResolvedValue(sessao([]));
    respondendo({}, { "/users?": "PERMISSION_DENIED", "/users/seats": "PERMISSION_DENIED" });

    render(await UsuariosPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/não tem permissão/i)).toBeTruthy();
    // A referencia do log e o que o suporte pede quando alguem abre chamado.
    expect(screen.getByText(/t-1/)).toBeTruthy();
  });

  it("quem só consulta ve a lista, e não o botao de criar", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.user.view"]));
    respondendo({ "/users?": paginaVazia, "/users/seats": { used: 3, limit: 10 } });

    render(await UsuariosPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByRole("link", { name: "Novo usuário" })).toBeNull();
  });

  it("quem gerencia ve o botao de criar", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.user.view", "core.user.manage"]));
    respondendo({ "/users?": paginaVazia, "/users/seats": { used: 3, limit: 10 } });

    render(await UsuariosPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("link", { name: "Novo usuário" }).getAttribute("href")).toBe(
      "/usuarios/novo",
    );
  });

  it("avisa que a licença chegou ao teto ANTES de alguem preencher o cadastro", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.user.view", "core.user.manage"]));
    respondendo({ "/users?": paginaVazia, "/users/seats": { used: 10, limit: 10 } });

    render(await UsuariosPage({ searchParams: Promise.resolve({}) }));
    // Descobrir o teto no ultimo campo do formulario e a pior hora possivel.
    expect(screen.getByText(/teto atingido/i)).toBeTruthy();
  });

  it("leva a busca e a página da URL para a consulta da API", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.user.view"]));
    respondendo({ "/users?": paginaVazia, "/users/seats": { used: 1, limit: null } });

    render(
      await UsuariosPage({
        searchParams: Promise.resolve({ search: "ana", page: "3", includeInactive: "1" }),
      }),
    );
    const consulta = chamarApi.mock.calls.map(String).find((c) => c.includes("/users?")) ?? "";
    expect(consulta).toContain("page=3");
    expect(consulta).toContain("search=ana");
    expect(consulta).toContain("includeInactive=true");
  });

  it("não aceita página invalida vinda da URL", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.user.view"]));
    respondendo({ "/users?": paginaVazia, "/users/seats": { used: 1, limit: null } });

    // `?page=-3` e `?page=abc` chegam de link colado e de robo de indexacao; a
    // API recusaria com 400 e a tela viraria erro em vez de listagem.
    render(await UsuariosPage({ searchParams: Promise.resolve({ page: "-3" }) }));
    const consulta = chamarApi.mock.calls.map(String).find((c) => c.includes("/users?")) ?? "";
    expect(consulta).toContain("page=1");
  });
});

describe("cadastro de usuário", () => {
  it("não existe para quem não gerencia usuários", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.user.view"]));
    respondendo({});
    // 404 e nao 403: quem nao gerencia nao precisa saber que a tela existe.
    await expect(NovoUsuarioPage()).rejects.toThrow("notFound");
    expect(naoEncontrado).toHaveBeenCalled();
  });

  it("abre para quem gerencia", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.user.manage"]));
    respondendo({ "/companies/current/branches": [] });
    render(await NovoUsuarioPage());
    expect(screen.getByRole("heading", { name: "Novo usuário" })).toBeTruthy();
    expect(naoEncontrado).not.toHaveBeenCalled();
  });
});

describe("edicao de usuário", () => {
  const usuario = {
    id: "u9",
    email: "bruno@exemplo.com.br",
    name: "Bruno Lima",
    role: "operator",
    isActive: true,
    lastLoginAt: null,
    branchIds: ["f-inativa"],
  };

  it("carrega também as filiais INATIVAS", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.user.manage"]));
    respondendo({
      "/users/u9": usuario,
      "/companies/current/branches": [
        {
          id: "f-inativa",
          code: "002",
          name: "Loja Fechada",
          document: null,
          isHeadquarters: false,
          isActive: false,
        },
      ],
    });

    render(await EditarUsuarioPage({ params: Promise.resolve({ userId: "u9" }) }));

    // O formulario reenvia a lista inteira de filiais marcadas. Uma filial que
    // nao aparecesse aqui teria o vinculo apagado em silencio - e ficar sem
    // NENHUM vinculo significa acesso a TODAS as filiais da empresa. A pessoa
    // terminaria com MAIS acesso do que tinha, por causa de uma tela que
    // escondeu um dado.
    const chamadas = chamarApi.mock.calls.map(String);
    expect(chamadas.some((c) => c.includes("/branches?includeInactive=true"))).toBe(true);

    const marcada = screen.getByRole("checkbox", { name: /Loja Fechada/ }) as HTMLInputElement;
    expect(marcada.checked).toBe(true);
    // E precisa dizer que a filial esta inativa, senao a lista parece errada.
    expect(screen.getByText(/filial inativa/i)).toBeTruthy();
  });

  it("sem a lista de filiais, a edição NÃO abre", async () => {
    // Com a lista vazia no lugar da falha, o formulario dizia "esta empresa
    // ainda nao tem filiais", e salvar apagava todos os vinculos - o que da
    // acesso a TODAS as filiais. Uma requisicao que falhou nao pode conceder
    // acesso.
    sessaoAtual.mockResolvedValue(sessao(["core.user.manage"]));
    respondendo({ "/users/u9": usuario }, { "/companies/current/branches": "INTERNAL_ERROR" });

    render(await EditarUsuarioPage({ params: Promise.resolve({ userId: "u9" }) }));

    expect(screen.queryByRole("button", { name: /Salvar/ })).toBeNull();
    expect(screen.getByText(/Não foi possível carregar a lista de filiais/)).toBeTruthy();
    expect(screen.getByText(/t-1/)).toBeTruthy();
  });
});

describe("cadastro de usuário sem a lista de filiais", () => {
  it("não oferece criar: o usuário nasceria com acesso a todas", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.user.manage"]));
    respondendo({}, { "/companies/current/branches": "INTERNAL_ERROR" });

    render(await NovoUsuarioPage());

    expect(screen.queryByRole("button", { name: /Criar/ })).toBeNull();
    expect(screen.getByText(/Não foi possível carregar a lista de filiais/)).toBeTruthy();
  });
});
