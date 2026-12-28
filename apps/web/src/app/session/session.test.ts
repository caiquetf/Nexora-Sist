import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Rotas de sessao.
 *
 * Sao elas que gravam o cookie, e o cookie e a sessao. O que estes casos
 * verificam: nenhum token volta ao navegador no corpo, o `httpOnly` esta la, o
 * `Secure` acompanha o protocolo real, e sair funciona mesmo com a API fora do
 * ar.
 */

/** Pote de cookies de mentira, com o suficiente da interface do Next. */
class Pote {
  readonly gravados = new Map<string, { value: string; options: Record<string, unknown> }>();
  private readonly existentes = new Map<string, string>();

  constructor(iniciais: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(iniciais)) this.existentes.set(k, v);
  }
  get(nome: string) {
    const value = this.existentes.get(nome);
    return value === undefined ? undefined : { name: nome, value };
  }
  set(nome: string, value: string, options: Record<string, unknown>) {
    this.gravados.set(nome, { value, options });
    this.existentes.set(nome, value);
  }
  delete(nome: string) {
    this.existentes.delete(nome);
    this.gravados.set(nome, { value: "", options: { apagado: true } });
  }
}

let pote: Pote;
const buscar = vi.fn();

vi.mock("next/headers", () => ({ cookies: async () => pote }));

beforeEach(() => {
  pote = new Pote();
  vi.stubGlobal("fetch", buscar);
  buscar.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const respostaApi = (status: number, corpo: unknown) =>
  buscar.mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(corpo),
  });

const TOKENS = {
  accessToken: "token-de-acesso",
  refreshToken: "token-de-renovacao",
  expiresInSeconds: 900,
};

describe("POST /session/login", () => {
  const pedir = (corpo: unknown, headers: Record<string, string> = {}) =>
    new Request("https://erp.empresa.com.br/session/login", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(corpo),
    });

  it("grava os dois cookies como httpOnly e NÃO devolve token no corpo", async () => {
    const { POST } = await import("./login/route");
    respostaApi(200, TOKENS);

    const resposta = await POST(pedir({ email: "a@b.com", password: "senha-longa-de-teste" }));
    const corpo = await resposta.json();

    // O que volta ao navegador nao tem credencial nenhuma.
    expect(JSON.stringify(corpo)).not.toContain("token-de-acesso");
    expect(JSON.stringify(corpo)).not.toContain("token-de-renovacao");

    const acesso = pote.gravados.get("nx_at");
    expect(acesso?.value).toBe("token-de-acesso");
    expect(acesso?.options.httpOnly).toBe(true);
    expect(acesso?.options.sameSite).toBe("lax");
    expect(pote.gravados.get("nx_rt")?.options.httpOnly).toBe(true);
  });

  it("em https marca Secure; em http NÃO marca", async () => {
    // Instalacao on-premise em LAN roda http puro, e um cookie `Secure` ali
    // simplesmente nao e gravado - o login pareceria funcionar e a pessoa
    // voltaria para a tela de entrada sem mensagem nenhuma.
    const { POST } = await import("./login/route");

    respostaApi(200, TOKENS);
    await POST(pedir({ email: "a@b.com", password: "senha-longa-de-teste" }));
    expect(pote.gravados.get("nx_at")?.options.secure).toBe(true);

    pote = new Pote();
    respostaApi(200, TOKENS);
    await POST(
      new Request("http://192.168.0.10:3000/session/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "a@b.com", password: "senha-longa-de-teste" }),
      }),
    );
    expect(pote.gravados.get("nx_at")?.options.secure).toBe(false);
  });

  it("repassa a origem para a API, senao o limite por IP vira um balde só", async () => {
    const { POST } = await import("./login/route");
    respostaApi(200, TOKENS);

    await POST(
      pedir(
        { email: "a@b.com", password: "senha-longa-de-teste" },
        { "x-forwarded-for": "203.0.113.7", "user-agent": "Navegador/1.0" },
      ),
    );

    const [, opcoes] = buscar.mock.calls[0] as [string, RequestInit];
    const cabecalhos = opcoes.headers as Record<string, string>;
    expect(cabecalhos["x-forwarded-for"]).toBe("203.0.113.7");
    expect(cabecalhos["user-agent"]).toBe("Navegador/1.0");
  });

  it("credencial errada não grava cookie e repassa o envelope da API", async () => {
    const { POST } = await import("./login/route");
    respostaApi(401, {
      code: "UNAUTHENTICATED",
      message: "E-mail ou senha invalidos.",
      details: [],
      traceId: "t",
    });

    const resposta = await POST(pedir({ email: "a@b.com", password: "errada-mas-longa" }));
    expect(resposta.status).toBe(401);
    expect((await resposta.json()).code).toBe("UNAUTHENTICATED");
    expect(pote.gravados.size).toBe(0);
  });

  it("multiplas empresas devolve a lista, sem gravar cookie", async () => {
    const { POST } = await import("./login/route");
    respostaApi(200, { companies: [{ id: "a", name: "Loja", role: "admin" }] });

    const resposta = await POST(pedir({ email: "a@b.com", password: "senha-longa-de-teste" }));
    expect((await resposta.json()).companies).toHaveLength(1);
    expect(pote.gravados.size).toBe(0);
  });

  it("corpo invalido não chega a chamar a API", async () => {
    const { POST } = await import("./login/route");
    const resposta = await POST(pedir({ email: "" }));
    expect(resposta.status).toBe(400);
    expect(buscar).not.toHaveBeenCalled();
  });
});

describe("POST /session/logout", () => {
  it("apaga os cookies mesmo com a API fora do ar", async () => {
    // Ficar preso dentro do sistema porque o servidor nao respondeu seria o pior
    // comportamento possivel num computador compartilhado.
    pote = new Pote({ nx_at: "token-de-acesso", nx_rt: "token-de-renovacao" });
    const { POST } = await import("./logout/route");
    buscar.mockRejectedValue(new Error("api fora"));

    const resposta = await POST();
    expect(resposta.status).toBe(200);
    expect(pote.gravados.get("nx_at")?.options.apagado).toBe(true);
    expect(pote.gravados.get("nx_rt")?.options.apagado).toBe(true);
  });
});

describe("GET /session/refresh", () => {
  const pedir = (next?: string) =>
    new Request(
      `https://erp.empresa.com.br/session/refresh${next ? `?next=${encodeURIComponent(next)}` : ""}`,
    );

  it("renova e volta para onde a pessoa estava", async () => {
    pote = new Pote({ nx_rt: "token-de-renovacao" });
    const { GET } = await import("./refresh/route");
    respostaApi(200, { ...TOKENS, accessToken: "token-novo" });

    const resposta = await GET(pedir("/usuarios?pagina=2"));
    expect(resposta.status).toBe(307);
    expect(resposta.headers.get("location")).toBe("/usuarios?pagina=2");
    expect(pote.gravados.get("nx_at")?.value).toBe("token-novo");
  });

  it("NUNCA redireciona para fora do sistema", async () => {
    // Token proprio: a troca de um token fica guardada por alguns segundos
    // (lib/renovar.ts), e repetir o do caso acima reaproveitaria a dele.
    pote = new Pote({ nx_rt: "token-de-renovacao-2" });
    const { GET } = await import("./refresh/route");
    respostaApi(200, TOKENS);

    const resposta = await GET(pedir("https://malicioso.com/roubo"));
    expect(resposta.headers.get("location")).toBe("/");
  });

  it("sem cookie de renovacao, manda para a entrada", async () => {
    const { GET } = await import("./refresh/route");
    const resposta = await GET(pedir("/usuarios"));
    expect(resposta.headers.get("location")).toBe("/entrar");
    expect(buscar).not.toHaveBeenCalled();
  });

  it("pedidos juntos com o MESMO token fazem UMA troca e todos saem com sessão", async () => {
    // A tela aberta, o menu pre-carregando paginas e duas abas chegam juntos
    // quando o acesso vence. Trocar uma vez por pedido gastava o token no
    // primeiro e fazia a API tomar os outros por roubo - a sessao caia.
    pote = new Pote({ nx_rt: "token-compartilhado" });
    const { GET } = await import("./refresh/route");
    respostaApi(200, { ...TOKENS, accessToken: "token-novo" });

    const respostas = await Promise.all([
      GET(pedir("/central")),
      GET(pedir("/central/planos")),
      GET(pedir("/pdv")),
    ]);

    expect(buscar).toHaveBeenCalledTimes(1);
    expect(respostas.map((r) => r.headers.get("location"))).toEqual([
      "/central",
      "/central/planos",
      "/pdv",
    ]);
    expect(pote.gravados.get("nx_at")?.value).toBe("token-novo");
  });

  it("renovacao recusada limpa a sessao, para não virar laco de redirecionamento", async () => {
    // Acontece quando a familia foi revogada por deteccao de reuso: o cookie
    // continua no navegador, mas nao vale mais nada.
    pote = new Pote({ nx_at: "velho", nx_rt: "revogado" });
    const { GET } = await import("./refresh/route");
    respostaApi(401, {
      code: "UNAUTHENTICATED",
      message: "Sessao invalida.",
      details: [],
      traceId: "t",
    });

    const resposta = await GET(pedir("/usuarios"));
    expect(resposta.headers.get("location")).toBe("/entrar");
    expect(pote.gravados.get("nx_rt")?.options.apagado).toBe(true);
  });
});
