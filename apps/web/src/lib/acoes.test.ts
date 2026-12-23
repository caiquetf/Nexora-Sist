import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A renovacao da sessao dentro da Server Action: o salvamento depois de minutos
 * na mesma tela nao pode cair, e nao pode gastar o token de renovacao duas
 * vezes nem gasta-lo sem guardar o novo.
 */

const jar = new Map<string, string>();
let gravavel = true;
const cabecalhos = new Headers();
const apiFetch = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined),
    set: (n: string, v: string) => {
      if (!gravavel) throw new Error("Cookies can only be modified in a Server Action");
      if (v === "") jar.delete(n);
      else jar.set(n, v);
    },
    delete: (n: string) => jar.delete(n),
  }),
  headers: async () => cabecalhos,
}));
vi.mock("./api", () => ({
  apiFetch: (...a: unknown[]) => apiFetch(...a),
  apiRequest: vi.fn(),
}));

const { chamarApi } = await import("./acoes");

const NOVOS = { accessToken: "acesso-novo", refreshToken: "renova-novo", expiresInSeconds: 900 };

beforeEach(() => {
  jar.clear();
  gravavel = true;
  apiFetch.mockImplementation(async (caminho: string) =>
    caminho === "/auth/refresh" ? { ok: true, data: NOVOS } : { ok: true, data: "dado" },
  );
});
afterEach(() => apiFetch.mockReset());

describe("chamarApi e a sessão vencida", () => {
  it("com o crachá de acesso, usa ele e não renova", async () => {
    jar.set("nx_at", "acesso-velho");
    await chamarApi("/x");
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledWith("/x", { token: "acesso-velho" });
  });

  it("só com o de renovação, renova, grava o par novo e chama com o acesso novo", async () => {
    jar.set("nx_rt", "renova-1");
    await chamarApi("/central/clients", { method: "POST", body: {} });
    expect(apiFetch).toHaveBeenNthCalledWith(1, "/auth/refresh", {
      method: "POST",
      body: { refreshToken: "renova-1" },
    });
    expect(apiFetch).toHaveBeenLastCalledWith("/central/clients", {
      method: "POST",
      body: {},
      token: "acesso-novo",
    });
    expect(jar.get("nx_at")).toBe("acesso-novo");
    expect(jar.get("nx_rt")).toBe("renova-novo");
  });

  it("chamadas em paralelo renovam UMA vez: o mesmo token duas vezes derruba a sessão", async () => {
    jar.set("nx_rt", "renova-2");
    await Promise.all([chamarApi("/a"), chamarApi("/b"), chamarApi("/c")]);
    expect(apiFetch.mock.calls.filter(([c]) => c === "/auth/refresh")).toHaveLength(1);
  });

  it("na renderização, onde não se grava cookie, não gasta o token de renovação", async () => {
    jar.set("nx_rt", "renova-3");
    gravavel = false;
    await chamarApi("/x");
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch).toHaveBeenCalledWith("/x", { token: undefined });
    expect(jar.get("nx_rt")).toBe("renova-3");
  });

  it("renovação recusada segue sem token: a API responde a recusa", async () => {
    jar.set("nx_rt", "renova-4");
    apiFetch.mockImplementation(async (c: string) =>
      c === "/auth/refresh" ? { ok: false, error: {} } : { ok: false, status: 401 },
    );
    await chamarApi("/x");
    expect(apiFetch).toHaveBeenLastCalledWith("/x", { token: undefined });
  });
});
