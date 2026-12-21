import { describe, expect, it } from "vitest";
import { precoParaOCliente } from "./tabela-de-preco.js";

const tabela = (parcial: Partial<Parameters<typeof precoParaOCliente>[1] & object> = {}) => ({
  isActive: true,
  adjustmentPercent: "-10",
  precoFixo: null,
  ...parcial,
});

describe("preco para o cliente", () => {
  it("sem tabela, vale o preco de venda", () => {
    expect(precoParaOCliente("29.900000", null, "BRL")).toBe("29.900000");
  });

  it("aplica o ajuste e arredonda pela moeda", () => {
    // 29,90 - 10% = 26,91
    expect(precoParaOCliente("29.900000", tabela(), "BRL")).toBe("26.91");
    // 29,45 - 10% = 26,505 -> 26,51 (meio para cima)
    expect(precoParaOCliente("29.450000", tabela(), "BRL")).toBe("26.51");
    // Moeda sem centavos.
    expect(precoParaOCliente("1000", tabela({ adjustmentPercent: "-3.3" }), "JPY")).toBe("967");
  });

  it("acrescimo tambem e ajuste", () => {
    expect(precoParaOCliente("10", tabela({ adjustmentPercent: "15" }), "BRL")).toBe("11.50");
  });

  it("o preco fixo vence o ajuste - e vale ate para produto sem preco de venda", () => {
    expect(precoParaOCliente("29.90", tabela({ precoFixo: "12.000000" }), "BRL")).toBe("12.000000");
    expect(precoParaOCliente(null, tabela({ precoFixo: "12" }), "BRL")).toBe("12");
  });

  it("tabela desativada volta ao preco de venda, inclusive no item com preco fixo", () => {
    const desligada = tabela({ isActive: false, precoFixo: "12" });
    expect(precoParaOCliente("29.90", desligada, "BRL")).toBe("29.90");
  });

  it("produto sem preco de venda e sem preco fixo continua sem preco", () => {
    expect(precoParaOCliente(null, tabela(), "BRL")).toBeNull();
  });
});
