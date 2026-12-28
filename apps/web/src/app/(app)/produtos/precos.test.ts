import { describe, expect, it } from "vitest";
import { custoDaCompra, markupDe, paraMicros, vendaPeloMarkup } from "./precos";

describe("as contas da ficha de preços", () => {
  it("o exemplo do Venda Plus: compra 59, custo 59, venda 120 = markup 103,39%", () => {
    expect(custoDaCompra("59.00", "0")).toBe("59.00");
    expect(markupDe("59.00", "120.00")).toBe("103.39");
  });

  it("custo financeiro entra por cima da compra, sem erro de ponto flutuante", () => {
    // 59 x 1,1 em `number` da 64,900000000000006.
    expect(custoDaCompra("59", "10")).toBe("64.90");
    expect(custoDaCompra("0.10", "33.3333")).toBe("0.13");
    expect(custoDaCompra("59", "")).toBe("59.00");
  });

  it("markup digitado dá o preço, e o preço dá o mesmo markup de volta", () => {
    expect(vendaPeloMarkup("59.00", "103.39")).toBe("120.00");
    expect(vendaPeloMarkup("64.90", "100")).toBe("129.80");
    expect(markupDe("64.90", "129.80")).toBe("100.00");
  });

  it("venda abaixo do custo mostra markup negativo, em vez de esconder", () => {
    expect(markupDe("100", "90")).toBe("-10.00");
  });

  it("texto que não é número não vira conta: vazio, nunca NaN", () => {
    // NaN atravessa comparacao calado (CLAUDE.md); aqui ele nem nasce.
    expect(paraMicros("abc")).toBeNull();
    expect(paraMicros("1,5")).toBeNull();
    expect(custoDaCompra("", "10")).toBe("");
    expect(custoDaCompra("59", "dez")).toBe("");
    expect(markupDe("0", "10")).toBe("");
    expect(markupDe("59", "")).toBe("");
    expect(vendaPeloMarkup("", "50")).toBe("");
  });
});
