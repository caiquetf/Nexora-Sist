import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { AuditRecord } from "@nexora/contracts";

/**
 * Trilha de auditoria.
 *
 * Dois riscos especificos desta tela: a exportacao sair diferente do que a
 * pessoa esta vendo, e o filtro por data cortar o proprio dia informado.
 */

const chamarApi = vi.fn();
const pedirApi = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
  pedirApi: (...a: unknown[]) => pedirApi(...a),
}));

let consulta = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/auditoria",
  useSearchParams: () => consulta,
}));

const { default: AuditoriaPage } = await import("./page");
const { GET: exportar } = await import("./exportar/route");

const registros: readonly AuditRecord[] = [
  {
    id: "a1",
    occurredAt: "2026-08-18T13:05:00.000Z",
    action: "core.user.update",
    entityType: "user",
    entityId: "u9",
    outcome: "success",
    userId: "u1",
    userName: "Ana Souza",
    userEmail: "ana@exemplo.com.br",
    ipAddress: "10.0.0.4",
    before: { role: "operator" },
    after: { role: "manager" },
  },
  {
    id: "a2",
    occurredAt: "2026-08-18T12:00:00.000Z",
    action: "core.company.update",
    entityType: null,
    entityId: null,
    outcome: "failure",
    userId: null,
    userName: null,
    userEmail: null,
    ipAddress: null,
    before: null,
    after: null,
  },
];

const respostaDaTrilha = () =>
  chamarApi.mockResolvedValue({
    ok: true,
    data: { items: registros, total: 2, page: 1, pageSize: 50 },
  });

beforeEach(() => {
  chamarApi.mockReset();
  pedirApi.mockReset();
  consulta = new URLSearchParams();
});
afterEach(cleanup);

describe("listagem", () => {
  it("o dia informado entra INTEIRO no periodo", async () => {
    respostaDaTrilha();
    await AuditoriaPage({
      searchParams: Promise.resolve({ from: "2026-08-01", to: "2026-08-18" }),
    });

    const pedido = String(chamarApi.mock.calls[0]?.[0]);
    expect(pedido).toContain("from=2026-08-01T00%3A00%3A00.000Z");
    // Sem a hora final, filtrar "ate hoje" esconderia tudo o que aconteceu
    // hoje - e o dia de hoje e justamente o que se investiga.
    expect(pedido).toContain("to=2026-08-18T23%3A59%3A59.999Z");
  });

  it("ator nulo aparece como Sistema, e nao como celula vazia", async () => {
    respostaDaTrilha();
    render(await AuditoriaPage({ searchParams: Promise.resolve({}) }));
    // Migration, tarefa agendada e gatilho nao tem usuario; celula vazia
    // pareceria registro incompleto.
    expect(within(screen.getByRole("table")).getByText("Sistema")).toBeTruthy();
  });

  it("o antes e o depois ficam fechados ate alguem pedir", async () => {
    respostaDaTrilha();
    render(await AuditoriaPage({ searchParams: Promise.resolve({}) }));
    const detalhes = screen.getByRole("table").querySelectorAll("details");
    expect(detalhes.length).toBeGreaterThan(0);
    // Abrir todas transformaria a trilha num muro de JSON.
    expect([...detalhes].every((d) => !(d as HTMLDetailsElement).open)).toBe(true);
  });

  it("explica a recusa em vez de mostrar tela quebrada", async () => {
    chamarApi.mockResolvedValue({
      ok: false,
      status: 403,
      error: { code: "PERMISSION_DENIED", message: "negado", details: [], traceId: "t-3" },
    });
    render(await AuditoriaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/nao tem permissao/i)).toBeTruthy();
  });
});

describe("exportacao", () => {
  it("o link carrega os mesmos filtros da tela, sem a pagina", async () => {
    consulta = new URLSearchParams("action=core.user&outcome=failure&page=4");
    respostaDaTrilha();
    render(await AuditoriaPage({ searchParams: Promise.resolve({ action: "core.user" }) }));

    const destino = screen.getByRole("link", { name: /Exportar CSV/ }).getAttribute("href") ?? "";
    expect(destino).toContain("action=core.user");
    expect(destino).toContain("outcome=failure");
    // Exportar so a pagina visivel produz um arquivo silenciosamente
    // incompleto - e quem abre so descobre contando linhas.
    expect(destino).not.toContain("page=");
  });

  it("o link diz que exporta o filtro, e nao a base inteira", async () => {
    consulta = new URLSearchParams("action=core.user");
    respostaDaTrilha();
    render(await AuditoriaPage({ searchParams: Promise.resolve({ action: "core.user" }) }));
    expect(screen.getByRole("link", { name: /Exportar CSV deste filtro/ })).toBeTruthy();
  });

  it("repassa o corpo da API como arquivo, sem le-lo na memoria", async () => {
    const corpo = new ReadableStream();
    pedirApi.mockResolvedValue({ ok: true, status: 200, body: corpo });

    const resposta = await exportar({
      nextUrl: new URL("https://erp.exemplo.com.br/auditoria/exportar?action=core.user"),
    } as never);

    expect(String(pedirApi.mock.calls[0]?.[0])).toBe("/audit/export?action=core.user");
    expect(resposta.body).toBe(corpo);
    expect(resposta.headers.get("content-disposition")).toContain("attachment");
    // Trilha e dado do cliente: nenhum intermediario guarda copia.
    expect(resposta.headers.get("cache-control")).toBe("no-store");
  });

  it("nao oferece download quando a API recusa", async () => {
    pedirApi.mockResolvedValue({ ok: false, status: 403, body: null });

    const resposta = await exportar({
      nextUrl: new URL("https://erp.exemplo.com.br/auditoria/exportar"),
    } as never);

    // Um 403 repassado com `content-disposition` salvaria uma pagina de erro
    // com extensao .csv, e a pessoa descobriria ao abrir a planilha.
    expect(resposta.status).toBe(403);
    expect(resposta.headers.get("content-disposition")).toBeNull();
  });
});
