import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * Configuracoes de desconto: o que a tela promete.
 *
 * O dono nao ganha formulario - a API recusaria, e a tela nao oferece o que
 * nao existe. O select de cada pessoa abre no estado que ela TEM: aberto no
 * errado, o "salvar" seguinte trocaria o limite de alguem sem ninguem pedir.
 */

const chamarApi = vi.fn();
const revalidatePath = vi.fn();

vi.mock("../../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

const { PainelDeDescontos } = await import("./painel");
const { definirDaPessoa, definirPagamento } = await import("./acoes");
import { tetoDoFormulario } from "../../produtos/teto";
import type { PoliticaDeDesconto } from "./tipos";

const nada = vi.fn(async () => ({ ok: true }) as const);

const POLITICA: PoliticaDeDesconto = {
  defaultLimitPercent: "5.0000",
  paymentDiscountPercent: "10.0000",
  paymentDiscountMethods: ["cash", "pix"],
  pessoas: [
    { userId: "u1", name: "Ana", email: "a@x", role: "owner", limitPercent: null, proprio: false },
    {
      userId: "u2",
      name: "Bia",
      email: "b@x",
      role: "operator",
      limitPercent: "5.0000",
      proprio: false,
    },
    {
      userId: "u3",
      name: "Caio",
      email: "c@x",
      role: "manager",
      limitPercent: "20.0000",
      proprio: true,
    },
    {
      userId: "u4",
      name: "Duda",
      email: "d@x",
      role: "operator",
      limitPercent: null,
      proprio: true,
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a tela de descontos", () => {
  it("o dono aparece sem limite e sem formulario", () => {
    render(
      <PainelDeDescontos
        politica={POLITICA}
        definirPadrao={nada}
        definirDaPessoa={nada}
        definirPagamento={nada}
      />,
    );
    expect(screen.queryByLabelText("Limite de Ana")).toBeNull();
    expect(screen.getByLabelText("Limite de Bia")).toBeTruthy();
  });

  it("cada select abre no estado que a pessoa tem", () => {
    render(
      <PainelDeDescontos
        politica={POLITICA}
        definirPadrao={nada}
        definirDaPessoa={nada}
        definirPagamento={nada}
      />,
    );
    const valor = (nome: string) =>
      (screen.getByLabelText(`Limite de ${nome}`) as HTMLSelectElement).value;
    expect(valor("Bia")).toBe("padrao");
    expect(valor("Caio")).toBe("proprio");
    expect(valor("Duda")).toBe("livre");
    expect((screen.getByLabelText(/Desconto máximo/) as HTMLInputElement).value).toBe("5");
  });
});

describe("o desconto de pagamento", () => {
  it("abre com o percentual e as formas que a loja tem", () => {
    render(
      <PainelDeDescontos
        politica={POLITICA}
        definirPadrao={nada}
        definirDaPessoa={nada}
        definirPagamento={nada}
      />,
    );
    expect((screen.getByLabelText(/^Desconto \(%\)/) as HTMLInputElement).value).toBe("10");
    const marcada = (nome: string) => (screen.getByLabelText(nome) as HTMLInputElement).checked;
    expect(marcada("Dinheiro")).toBe(true);
    expect(marcada("Pix")).toBe(true);
    expect(marcada("Crédito")).toBe(false);
  });

  it("manda todas as formas marcadas", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    const f = new FormData();
    f.set("paymentDiscountPercent", "10");
    f.append("paymentDiscountMethods", "cash");
    f.append("paymentDiscountMethods", "pix");
    const r = await definirPagamento({ ok: true }, f);
    expect(r.ok).toBe(true);
    expect(chamarApi).toHaveBeenCalledWith(
      "/sales/discount-policy/payment",
      expect.objectContaining({
        method: "PUT",
        body: { paymentDiscountPercent: "10", paymentDiscountMethods: ["cash", "pix"] },
      }),
    );
  });

  it("a recusa da API volta para a tela", async () => {
    chamarApi.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "escolha ao menos uma forma",
        details: [],
        traceId: "t",
      },
    });
    const f = new FormData();
    f.set("paymentDiscountPercent", "10");
    expect((await definirPagamento({ ok: true }, f)).ok).toBe(false);
  });
});

describe("as acoes", () => {
  const dados = (modo: string, limitPercent = "") => {
    const f = new FormData();
    f.set("userId", "u2");
    f.set("modo", modo);
    f.set("limitPercent", limitPercent);
    return f;
  };

  it("voltar ao padrao apaga o limite proprio", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    await definirDaPessoa({ ok: true }, dados("padrao"));
    expect(chamarApi).toHaveBeenCalledWith(
      "/sales/discount-policy/users/u2",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("sem limite manda null - e nao o percentual que ficou no campo", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    await definirDaPessoa({ ok: true }, dados("livre", "20"));
    expect(chamarApi).toHaveBeenCalledWith(
      "/sales/discount-policy/users/u2",
      expect.objectContaining({ method: "PUT", body: { limitPercent: null } }),
    );
  });

  it("limite proprio manda o percentual digitado", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    await definirDaPessoa({ ok: true }, dados("proprio", "12.5"));
    expect(chamarApi).toHaveBeenCalledWith(
      "/sales/discount-policy/users/u2",
      expect.objectContaining({ body: { limitPercent: "12.5" } }),
    );
  });
});

describe("o teto do produto no formulario", () => {
  it("o tipo escolhido leva o valor, e o outro vai vazio para ser limpo", () => {
    const teto = (tipo: string, valor: string) => {
      const f = new FormData();
      f.set("maxDiscountKind", tipo);
      f.set("maxDiscountValue", valor);
      return tetoDoFormulario(f);
    };
    expect(teto("percent", "10")).toEqual({
      maxDiscountPercent: "10",
      maxDiscountAmount: "",
    });
    expect(teto("amount", "15")).toEqual({
      maxDiscountPercent: "",
      maxDiscountAmount: "15",
    });
    expect(teto("", "15")).toEqual({
      maxDiscountPercent: "",
      maxDiscountAmount: "",
    });
  });
});
