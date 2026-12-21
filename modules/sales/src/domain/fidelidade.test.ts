import { describe, expect, it } from "vitest";
import { premioNaCompra, selosDaCompra } from "./fidelidade.js";

describe("os selos de uma compra", () => {
  it("um a cada 100, sem fracao", () => {
    expect(selosDaCompra("99.99", "100", "0")).toBe(0);
    expect(selosDaCompra("100", "100", "0")).toBe(1);
    expect(selosDaCompra("150", "100", "0")).toBe(1);
    expect(selosDaCompra("200", "100", "0")).toBe(2);
    expect(selosDaCompra("1099.99", "100", "0")).toBe(10);
  });

  it("desconto de pagamento OU selo", () => {
    expect(selosDaCompra("300", "100", "0.01")).toBe(0);
  });

  it("passo invalido ou compra zerada nao da selo", () => {
    expect(selosDaCompra("300", "0", "0")).toBe(0);
    expect(selosDaCompra("0", "100", "0")).toBe(0);
  });
});

describe("o premio na compra", () => {
  it("usa o premio inteiro, ou o valor da compra se for menor - o resto se perde", () => {
    expect(Number(premioNaCompra("150", "320"))).toBe(150);
    expect(Number(premioNaCompra("150", "120"))).toBe(120);
    expect(Number(premioNaCompra("150", "0"))).toBe(0);
    expect(Number(premioNaCompra("0", "100"))).toBe(0);
  });
});
