import { describe, expect, it } from "vitest";
import { currencyDecimals, rateDecimals } from "./currency.js";
import {
  checkedExchangeRate,
  entryImbalance,
  roundMoney,
  roundRate,
  sumMoney,
  toBaseCurrency,
  toDecimal,
  toMinorUnits,
  toStoredAmount,
  toStoredRate,
  unitPriceFromTotal,
} from "./money.js";

describe("casas decimais por moeda", () => {
  it("usa 2 casas por padrao e respeita as excecoes da ISO 4217", () => {
    expect(currencyDecimals("BRL")).toBe(2);
    expect(currencyDecimals("usd")).toBe(2);
    expect(currencyDecimals("JPY")).toBe(0);
    expect(currencyDecimals("KWD")).toBe(3);
    expect(currencyDecimals("CLF")).toBe(4);
  });

  it("trata moeda desconhecida como 2 casas, sem lancar", () => {
    expect(currencyDecimals("XYZ")).toBe(2);
  });

  it("da folga de 4 casas a uma taxa em relacao ao valor", () => {
    expect(rateDecimals("BRL")).toBe(6);
    expect(rateDecimals("JPY")).toBe(4);
  });
});

describe("exatidao decimal", () => {
  it("nao reproduz o erro de ponto flutuante do IEEE 754", () => {
    expect(0.1 + 0.2).not.toBe(0.3); // o problema que este modulo existe para evitar
    expect(sumMoney(["0.1", "0.2"], "BRL").toFixed()).toBe("0.3");
  });

  it("converte number pela representacao textual, sem herdar o erro binario", () => {
    expect(toDecimal(38.6).toFixed()).toBe("38.6");
  });

  it("recusa valor nao finito", () => {
    expect(() => toDecimal(Number.NaN)).toThrow(RangeError);
    expect(() => toDecimal(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it("mantem exatidao numa soma longa que acumularia erro em float", () => {
    const cents = Array.from({ length: 1000 }, () => "0.01");
    expect(sumMoney(cents, "BRL").toFixed()).toBe("10");
  });
});

describe("arredondamento", () => {
  it("arredonda meio para cima", () => {
    expect(roundMoney("1.005", "BRL").toFixed()).toBe("1.01");
    expect(roundMoney("2.675", "BRL").toFixed()).toBe("2.68"); // float daria 2.67
  });

  it("arredonda conforme a moeda, nao conforme 2 casas fixas", () => {
    expect(roundMoney("1234.56", "JPY").toFixed()).toBe("1235");
    expect(roundMoney("1.23456", "KWD").toFixed()).toBe("1.235");
  });
});

describe("persistencia", () => {
  it("entrega string para preservar a precisao de NUMERIC", () => {
    const stored = toStoredAmount("1234.5", "BRL");
    expect(typeof stored).toBe("string");
  });

  it("mantem a escala da moeda, com os zeros a direita", () => {
    expect(toStoredAmount("1234.5", "BRL")).toBe("1234.50");
    expect(toStoredAmount("10", "BRL")).toBe("10.00");
    expect(toStoredAmount("1234.5", "JPY")).toBe("1235");
    expect(toStoredAmount("1.2", "KWD")).toBe("1.200");
  });

  it("usa representacao natural para taxa, sem inventar precisao", () => {
    expect(toStoredRate(roundRate("1.5", "BRL"))).toBe("1.5");
  });
});

describe("taxa de cambio", () => {
  it("recusa taxa zero ou negativa", () => {
    expect(() => checkedExchangeRate("0")).toThrow(RangeError);
    expect(() => checkedExchangeRate("-1.5")).toThrow(RangeError);
  });

  it("preserva casas suficientes para moedas de unidade muito pequena", () => {
    expect(checkedExchangeRate("0.0000112").toFixed()).toBe("0.0000112");
  });

  it("converte para a moeda dos livros arredondando na moeda de destino", () => {
    expect(toBaseCurrency("100", "5.4321", "BRL").toFixed()).toBe("543.21");
  });
});

describe("preco unitario derivado de um total", () => {
  it("devolve o preco mais limpo que ainda reconcilia com o total", () => {
    const unit = unitPriceFromTotal("590", "38.6", "BRL");
    expect(unit.toFixed()).toBe("15.285");
    expect(toStoredAmount(unit.times("38.6"), "BRL")).toBe("590.00");
  });

  it("usa a propria precisao da moeda quando ela ja fecha", () => {
    expect(unitPriceFromTotal("100", "4", "BRL").toFixed()).toBe("25");
  });

  it("lanca em quantidade zero em vez de devolver zero silenciosamente", () => {
    expect(() => unitPriceFromTotal("100", "0", "BRL")).toThrow(RangeError);
  });
});

describe("menor unidade da moeda", () => {
  it("respeita moedas de zero e de tres casas", () => {
    expect(toMinorUnits("12.34", "BRL")).toBe(1234n);
    expect(toMinorUnits("1234", "JPY")).toBe(1234n);
    expect(toMinorUnits("1.234", "KWD")).toBe(1234n);
  });
});

describe("equilibrio de lancamento contabil", () => {
  it("reconhece um lancamento equilibrado", () => {
    expect(entryImbalance(["100.00"], ["60.00", "40.00"], "BRL").isZero()).toBe(true);
  });

  it("expoe o lado e o tamanho do desequilibrio", () => {
    expect(entryImbalance(["100.00"], ["99.99"], "BRL").toFixed()).toBe("0.01");
    expect(entryImbalance(["99.99"], ["100.00"], "BRL").toFixed()).toBe("-0.01");
  });

  it("fecha em zero num rateio que erraria em float", () => {
    // 0.1 * 3 = 0.30000000000000004 em IEEE 754
    expect(entryImbalance(["0.30"], ["0.10", "0.10", "0.10"], "BRL").isZero()).toBe(true);
  });
});
