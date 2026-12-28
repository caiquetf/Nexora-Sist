import { describe, expect, it } from "vitest";
import { precoLiquido, reais, somar, totalDaLinha, totalDaNota } from "./contas";

describe("as contas da nota na tela", () => {
  it("linha: quantidade vezes preço, menos o desconto", () => {
    expect(totalDaLinha("10", "3")).toBe("30.00");
    expect(totalDaLinha("2", "12.345679", "1")).toBe("23.69");
    expect(totalDaLinha("x", "3")).toBe("");
  });

  it("o preço de compra é o líquido do desconto", () => {
    expect(precoLiquido("4", "10", "2")).toBe("9.5");
    expect(precoLiquido("4", "10")).toBe("10");
    expect(precoLiquido("1", "10", "50")).toBe("0");
  });

  it("o total fecha com a nota de exemplo", () => {
    const produtos = somar([totalDaLinha("10", "3"), totalDaLinha("2", "12.345679")]);
    expect(produtos).toBe("54.69");
    expect(totalDaNota(produtos, { frete: "5", seguro: "", outras: "4", desconto: "1" })).toBe(
      "62.69",
    );
  });

  it("em reais, para ler", () => {
    expect(reais("1234.5")).toBe("1.234,50");
    expect(reais("")).toBe("—");
  });
});
