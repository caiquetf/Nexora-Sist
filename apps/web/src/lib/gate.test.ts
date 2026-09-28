import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * O portao de autenticacao e a leitura de sessao do lado do servidor.
 *
 * Sao as duas pecas entre o cookie e a tela. Se o portao deixar passar, uma
 * pagina protegida renderiza para quem nao tem sessao; se ele apertar demais,
 * a propria tela de entrada passa a exigir sessao e o sistema entra em laco.
 */

const buscar = vi.fn();
let cookiesDoServidor: Record<string, string> = {};

/** `redirect` do Next interrompe a renderizacao lancando; o duble faz o mesmo. */
class Desvio extends Error {
  constructor(readonly destino: string) {
    super(`redirect:${destino}`);
  }
}

vi.mock("next/navigation", () => ({
  redirect: (destino: string) => {
    throw new Desvio(destino);
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (nome: string) => {
      const value = cookiesDoServidor[nome];
      return value === undefined ? undefined : { name: nome, value };
    },
  }),
}));

const { middleware, config } = await import("../middleware");
const { exigirSessao, navegacao } = await import("./sessao-servidor");
const { ACCESS_COOKIE, REFRESH_COOKIE } = await import("./session");

beforeEach(() => {
  cookiesDoServidor = {};
  vi.stubGlobal("fetch", buscar);
  buscar.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const respostaApi = (status: number, corpo: unknown) =>
  buscar.mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(corpo),
    headers: new Headers({ "content-type": "application/json" }),
  });

/** Requisicao com o mínimo que o middleware le: caminho, origem e cookies. */
function pedido(caminho: string, cookies: Record<string, string> = {}) {
  const url = new URL(caminho, "https://erp.exemplo.com.br");
  return {
    nextUrl: url,
    headers: new Headers(),
    cookies: {
      get: (nome: string) => {
        const value = cookies[nome];
        return value === undefined ? undefined : { name: nome, value };
      },
    },
  } as unknown as Parameters<typeof middleware>[0];
}

describe("portao de autenticacao", () => {
  it("deixa passar quem tem cookie de acesso", () => {
    const resposta = middleware(pedido("/usuarios", { [ACCESS_COOKIE]: "tok" }));
    expect(resposta.headers.get("location")).toBeNull();
    expect(resposta.status).toBe(200);
  });

  it("manda renovar preservando o caminho e a query", () => {
    const resposta = middleware(pedido("/usuarios?pagina=3", { [REFRESH_COOKIE]: "ref" }));
    const destino = new URL(resposta.headers.get("location") ?? "");
    expect(destino.pathname).toBe("/session/refresh");
    // Perder a tela em que a pessoa estava a cada renovacao e o defeito que
    // justifica o portao viver no middleware.
    expect(destino.searchParams.get("next")).toBe("/usuarios?pagina=3");
  });

  it("manda entrar quando não ha nem cookie de renovacao", () => {
    const resposta = middleware(pedido("/usuarios", {}));
    const destino = new URL(resposta.headers.get("location") ?? "");
    expect(destino.pathname).toBe("/entrar");
    expect(destino.searchParams.get("next")).toBe("/usuarios");
  });

  it("não carrega um `next` inutil quando o destino era a raiz", () => {
    const resposta = middleware(pedido("/", {}));
    const destino = new URL(resposta.headers.get("location") ?? "");
    expect(destino.pathname).toBe("/entrar");
    expect(destino.searchParams.get("next")).toBeNull();
  });

  it("não exige sessão na tela de entrada, na instalação nem nas rotas de sessão", () => {
    // Exigir sessao para entrar seria um laco de redirecionamento.
    for (const caminho of ["/entrar", "/entrar?next=/x", "/instalacao", "/session/refresh"]) {
      const resposta = middleware(pedido(caminho));
      expect(resposta.headers.get("location")).toBeNull();
    }
    // Prefixo nao e o bastante: `/entrarx` nao e a tela de entrada.
    expect(middleware(pedido("/entrarx")).headers.get("location")).toMatch(/\/entrar/);
  });

  it("só os arquivos estáticos ficam fora do middleware", () => {
    // Ancorado porque e assim que o Next avalia o matcher: sem `^` e `$`, o
    // `.test` casaria no meio do caminho.
    const alcance = new RegExp(`^${config.matcher[0]}$`);
    expect(alcance.test("/_next/static/chunk.js")).toBe(false);
    expect(alcance.test("/fonts/jetbrains-mono-latin.woff2")).toBe(false);
    expect(alcance.test("/usuarios")).toBe(true);
    // A tela de entrada PASSA pelo middleware: e onde a senha e digitada, e e
    // a que mais precisa da politica de conteudo.
    expect(alcance.test("/entrar")).toBe(true);
  });
});

describe("política de conteúdo", () => {
  const politicaDe = (caminho: string, cookies: Record<string, string> = {}) =>
    middleware(pedido(caminho, cookies)).headers.get("content-security-policy") ?? "";

  it("toda tela sai com a política, inclusive a de entrada", () => {
    expect(politicaDe("/entrar")).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);
    expect(politicaDe("/usuarios", { [ACCESS_COOKIE]: "tok" })).toMatch(/'nonce-/);
  });

  it("script só com nonce: nada de unsafe-inline para script", () => {
    const scripts = politicaDe("/entrar")
      .split("; ")
      .find((d) => d.startsWith("script-src"));
    expect(scripts).toBeDefined();
    expect(scripts).not.toMatch(/unsafe-inline/);
  });

  it("um nonce novo a cada requisição", () => {
    const nonce = (p: string) => /'nonce-([^']+)'/.exec(p)?.[1];
    expect(nonce(politicaDe("/entrar"))).not.toBe(nonce(politicaDe("/entrar")));
  });

  it("não deixa embutir a tela nem mandar dado para fora", () => {
    const p = politicaDe("/entrar");
    expect(p).toMatch(/frame-ancestors 'none'/);
    expect(p).toMatch(/connect-src 'self'/);
    expect(p).toMatch(/form-action 'self'/);
    expect(p).toMatch(/object-src 'none'/);
    expect(p).toMatch(/base-uri 'self'/);
  });

  it("em produção não libera eval nem websocket", async () => {
    const { politicaDeConteudo } = await import("./politica");
    const producao = politicaDeConteudo("abc", false);
    expect(producao).not.toMatch(/unsafe-eval|ws:/);
    expect(politicaDeConteudo("abc", true)).toMatch(/unsafe-eval/);
  });
});

describe("sessao do lado do servidor", () => {
  const sessao = {
    userId: "u1",
    email: "ana@exemplo.com.br",
    companyId: "c1",
    branchId: null,
    role: "admin",
    branches: [],
  };

  it("devolve os dados que a API respondeu", async () => {
    cookiesDoServidor[ACCESS_COOKIE] = "tok";
    respostaApi(200, sessao);
    await expect(exigirSessao()).resolves.toEqual(sessao);
  });

  it("manda entrar - e não renovar - quando a API recusa a sessao", async () => {
    cookiesDoServidor[ACCESS_COOKIE] = "tok";
    respostaApi(401, { error: { code: "UNAUTHORIZED", message: "sessao encerrada" } });
    // Mandar para a renovacao aqui seria um laco: o refresh tambem sera
    // recusado, porque o nonce ja girou.
    await expect(exigirSessao()).rejects.toThrow("redirect:/entrar");
  });

  it("manda entrar sem chamar a API quando não ha cookie", async () => {
    await expect(exigirSessao()).rejects.toThrow("redirect:/entrar");
    expect(buscar).not.toHaveBeenCalled();
  });

  it("ordena o menu pela ordem declarada, e não pela ordem da resposta", async () => {
    cookiesDoServidor[ACCESS_COOKIE] = "tok";
    respostaApi(200, {
      nav: [
        { group: "Cadastros", key: "b", href: "/b", label: "B", order: 20 },
        { group: "Cadastros", key: "a", href: "/a", label: "A", order: 10 },
      ],
    });
    expect((await navegacao()).map((i) => i.key)).toEqual(["a", "b"]);
  });

  it("devolve menu vazio quando a API falha, em vez de derrubar a tela", async () => {
    cookiesDoServidor[ACCESS_COOKIE] = "tok";
    respostaApi(503, { error: { code: "INTERNAL", message: "fora do ar" } });
    // O menu nao protege nada; sem ele a pessoa ainda le o que ja esta aberto.
    expect(await navegacao()).toEqual([]);
  });
});
