import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ESTADO_INICIAL } from "../../../lib/formulario";

/**
 * Tela de licenca.
 *
 * Duas regras do produto passam por aqui, e sao as mais faceis de quebrar sem
 * ninguem perceber: perpetua com manutencao vencida NAO afeta a operacao, e
 * nenhum estado de licenca impede ler, exportar ou migrar os dados.
 */

const chamarApi = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { default: LicencaPage } = await import("./page");
import type { EstadoDaLicenca } from "./estado";

const { EstadoDaInstalacao } = await import("./estado");
const { aplicarLicenca } = await import("./acoes");

const base: EstadoDaLicenca = {
  installationCode: "NXR-A2B3-C4D5-E6F7",
  license: {
    license_id: "LIC-1",
    billing_model: "perpetual",
    customer: { name: "Comercio Exemplo LTDA", document: "12345678000190" },
    edition: "business",
    modules: ["estoque"],
    engine: ">=0.1.0 <1.0.0",
    issued_at: "2026-01-01T00:00:00.000Z",
    perpetual_since: "2024-05-10T00:00:00.000Z",
    maintenance_until: "2026-05-10T00:00:00.000Z",
  },
  capabilities: {
    state: "active",
    canWrite: true,
    canConfigure: true,
    advancedReports: true,
    canUpdate: false,
    licensedModules: ["core", "estoque"],
    limits: { users: 10, companies: 1, branches: null },
    warning: {
      kind: "maintenance_expired",
      daysRemaining: null,
      message: "A manutenção venceu em 10/05/2026.",
      operationAffected: false,
    },
  },
};

beforeEach(() => chamarApi.mockReset());
afterEach(cleanup);

const desenhar = (estado: EstadoDaLicenca = base) =>
  render(<EstadoDaInstalacao estado={estado} acao={vi.fn(async () => ESTADO_INICIAL)} />);

describe("o que a tela promete", () => {
  it("perpétua com manutenção vencida diz que a operação NÃO é afetada", () => {
    desenhar();
    // Induzir renovacao por medo e o oposto do que o produto promete: bloquear
    // uma perpetua e quebra de contrato.
    expect(screen.getByText(/NÃO é afetada/i)).toBeTruthy();
  });

  it("assinatura vencida diz que a operação É afetada", () => {
    desenhar({
      ...base,
      capabilities: {
        ...base.capabilities,
        state: "read_only",
        canWrite: false,
        warning: {
          kind: "read_only",
          daysRemaining: null,
          message: "A licença está vencida há muito tempo.",
          operationAffected: true,
        },
      },
    });
    expect(screen.getByText(/A operação diária é afetada/i)).toBeTruthy();
  });

  it("promete leitura, exportação e backup em QUALQUER estado", () => {
    desenhar({
      ...base,
      capabilities: { ...base.capabilities, state: "read_only", canWrite: false },
    });
    // Nenhum mecanismo pode impedir o cliente de levar os proprios dados.
    expect(screen.getByText(/ler, exportar e fazer backup/i)).toBeTruthy();
  });

  it("oferece aplicar licença mesmo em somente leitura", () => {
    desenhar({
      ...base,
      capabilities: { ...base.capabilities, state: "read_only", canWrite: false },
    });
    // Sem isto, renovar exigiria acesso ao servidor e uma pendencia comercial
    // viraria chamado tecnico.
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeTruthy();
  });

  it("mostra os módulos contratados que a API enviou", () => {
    desenhar();
    // Enquanto as capacidades saiam com um `Set`, esta lista chegava vazia.
    expect(screen.getByText("estoque")).toBeTruthy();
  });

  it("teto nulo e ILIMITADO, e não zero", () => {
    desenhar();
    expect(screen.getByText("Sem limite")).toBeTruthy();
  });

  it("funciona sem licença nenhuma", () => {
    desenhar({
      installationCode: "NXR-A2B3-C4D5-E6F7",
      license: null,
      capabilities: {
        ...base.capabilities,
        state: "no_license",
        canWrite: false,
        canConfigure: false,
        licensedModules: [],
        limits: { users: 0, companies: 0, branches: 0 },
        warning: null,
      },
    });
    // E exatamente o estado em que o administrador mais precisa desta tela.
    expect(screen.getByText("Sem licença")).toBeTruthy();
    expect(screen.getByText("NXR-A2B3-C4D5-E6F7")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeTruthy();
  });
});

describe("aplicar", () => {
  it("apara espacos e quebras do copiar e colar", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("license", "\n  payload.assinatura  \n");

    await aplicarLicenca(ESTADO_INICIAL, dados);

    const corpo = chamarApi.mock.calls[0]?.[1] as { body: { license: string } };
    expect(corpo.body.license).toBe("payload.assinatura");
  });

  it("não chama a API com campo vazio", async () => {
    const estado = await aplicarLicenca(ESTADO_INICIAL, new FormData());
    expect(estado.campos?.license).toBeTruthy();
    expect(chamarApi).not.toHaveBeenCalled();
  });

  it("leva a recusa da API ao formulario", async () => {
    chamarApi.mockResolvedValue({
      ok: false,
      status: 400,
      error: {
        code: "VALIDATION_FAILED",
        message: "Licença recusada (bad_signature).",
        details: [],
        traceId: "t-42",
      },
    });
    render(<EstadoDaInstalacao estado={base} acao={aplicarLicenca} />);
    fireEvent.change(screen.getByLabelText(/Licença/), { target: { value: "x.y" } });
    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Aplicar" }).closest("form")!);
    });
    expect(screen.getByRole("alert").textContent).toContain("bad_signature");
  });
});

describe("página", () => {
  it("explica a recusa em vez de mostrar tela quebrada", async () => {
    chamarApi.mockResolvedValue({
      ok: false,
      status: 403,
      error: { code: "PERMISSION_DENIED", message: "negado", details: [], traceId: "t-8" },
    });
    render(await LicencaPage());
    expect(screen.getByText(/administra a licença/i)).toBeTruthy();
  });
});
