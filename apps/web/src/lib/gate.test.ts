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
function pedido(
  caminho: string,
  cookies: Record<string, string> = {},
  cabecalhos: Record<string, string> = {},
) {
  const url = new URL(caminho, "https://erp.exemplo.com.br");
  return {
    nextUrl: url,
    headers: new Headers(cabecalhos),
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
    const destino = new URL(resposta.headers.get("location") ?? "", "https://qualquer.base");
    expect(destino.pathname).toBe("/session/refresh");
    // Perder a tela em que a pessoa estava a cada renovacao e o defeito que
    // justifica o portao viver no middleware.
    expect(destino.searchParams.get("next")).toBe("/usuarios?pagina=3");
  });

  it("por tras do Tailscale, o destino usa o host do navegador, e nao localhost", () => {
    // O Next escuta em 127.0.0.1 e monta `nextUrl` com localhost: a URL dele
    // mandava o celular para ele mesmo.
    const tailscale = {
      host: "loja.tail1234.ts.net",
      "x-forwarded-proto": "https",
      "x-forwarded-host": "loja.tail1234.ts.net",
    };
    const casos: Record<string, string>[] = [{}, { [REFRESH_COOKIE]: "ref" }];
    for (const cookies of casos) {
      const local = middleware(pedido("/pdv", cookies, tailscale)).headers.get("location") ?? "";
      expect(new URL(local).origin).toBe("https://loja.tail1234.ts.net");
    }
    // Na janela do notebook, o host e 127.0.0.1 e o protocolo, http.
    const janela = middleware(pedido("/pdv", {}, { host: "127.0.0.1:43100" }));
    expect(new URL(janela.headers.get("location") ?? "").origin).toBe("https://127.0.0.1:43100");
  });

  it("host fora do formato não vira destino: cai na origem do servidor", () => {
    const resposta = middleware(pedido("/pdv", {}, { host: "evil.com/@x" }));
    expect(new URL(resposta.headers.get("location") ?? "").origin).toBe(
      "https://erp.exemplo.com.br",
    );
  });

  it("Server Action passa sem redirecionar: o POST desviado derrubava a tela", () => {
    for (const cookies of [{}, { [REFRESH_COOKIE]: "ref" }] as Record<string, string>[]) {
      const resposta = middleware(pedido("/central/clientes", cookies, { "next-action": "abc" }));
      expect(resposta.headers.get("location")).toBeNull();
    }
  });

  it("manda entrar quando não ha nem cookie de renovacao", () => {
    const resposta = middleware(pedido("/usuarios", {}));
    const destino = new URL(resposta.headers.get("location") ?? "", "https://qualquer.base");
    expect(destino.pathname).toBe("/entrar");
    expect(destino.searchParams.get("next")).toBe("/usuarios");
  });

  it("não carrega um `next` inutil quando o destino era a raiz", () => {
    const resposta = middleware(pedido("/", {}));
    const destino = new URL(resposta.headers.get("location") ?? "", "https://qualquer.base");
    expect(destino.pathname).toBe("/entrar");
    expect(destino.searchParams.get("next")).toBeNull();
  });

  it("não se aplica a tela de entrada nem as rotas de sessao", () => {
    // Ancorado porque e assim que o Next avalia o matcher: sem `^` e `$`, o
    // `.test` casaria no meio do caminho e `/session/refresh` pareceria
    // protegido por causa do segundo `/`.
    const alcance = new RegExp(`^${config.matcher[0]}$`);
    // Exigir sessao para entrar seria um laco de redirecionamento.
    expect(alcance.test("/entrar")).toBe(false);
    expect(alcance.test("/session/refresh")).toBe(false);
    expect(alcance.test("/_next/static/chunk.js")).toBe(false);
    expect(alcance.test("/fonts/jetbrains-mono-latin.woff2")).toBe(false);
    // O celular le o manifesto antes de haver sessao: sem isto, o "Adicionar a
    // tela inicial" recebia o redirecionamento para a entrada, e nao o icone.
    expect(alcance.test("/manifest.webmanifest")).toBe(false);
    expect(alcance.test("/icones/icone-192.png")).toBe(false);
    expect(alcance.test("/usuarios")).toBe(true);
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
