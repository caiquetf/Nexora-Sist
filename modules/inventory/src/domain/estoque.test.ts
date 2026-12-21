import { describe, expect, it } from "vitest";
import {
  TIPOS_DE_MOVIMENTO,
  ehEntrada,
  sinalDoMovimento,
  tipoDoEstorno,
  type TipoDeMovimento,
} from "./movimento.js";
import { cabeNaUnidade, casasUsadas, comparar, saoIguais, somar, subtrair } from "./quantidade.js";

describe("tipos de movimento", () => {
  it("o sentido esta no nome, e a quantidade e sempre positiva", () => {
    // Um unico tipo de ajuste que fosse para os dois lados obrigaria a
    // quantidade a carregar sinal - e quantidade com sinal e a origem classica
    // do movimento que some da soma: um "-5" digitado numa entrada vira saida.
    expect(ehEntrada("in")).toBe(true);
    expect(ehEntrada("adjust_in")).toBe(true);
    expect(ehEntrada("transfer_in")).toBe(true);
    expect(ehEntrada("out")).toBe(false);
    expect(ehEntrada("adjust_out")).toBe(false);
    expect(ehEntrada("transfer_out")).toBe(false);
  });

  it("todo tipo tem sinal, e nenhum ficou de fora", () => {
    // Um tipo novo sem sentido definido cairia no `else` do gatilho e viraria
    // saida em silencio. Este caso quebra no dia em que alguem acrescentar um.
    for (const tipo of TIPOS_DE_MOVIMENTO) {
      expect(Math.abs(sinalDoMovimento(tipo))).toBe(1);
    }
  });

  it("o estorno tem o sentido oposto, e estornar duas vezes volta ao inicio", () => {
    for (const tipo of TIPOS_DE_MOVIMENTO) {
      const estorno = tipoDoEstorno(tipo);
      expect(ehEntrada(estorno)).toBe(!ehEntrada(tipo));
      // A quebra e a excecao, e so no NOME: estorna como ajuste de entrada,
      // porque "quebra ao contrario" nao existe, e o estorno do estorno e um
      // ajuste de saida - o mesmo sentido da quebra original. O relatorio de
      // quebras conta a quebra de novo nesse caso (ver quebras.service.ts).
      if (tipo === "loss") {
        expect(estorno).toBe("adjust_in");
        expect(ehEntrada(tipoDoEstorno(estorno))).toBe(false);
      } else {
        expect(tipoDoEstorno(estorno)).toBe(tipo);
      }
    }
  });

  it("o sinal do estorno anula o do original", () => {
    for (const tipo of TIPOS_DE_MOVIMENTO as readonly TipoDeMovimento[]) {
      expect(sinalDoMovimento(tipo) + sinalDoMovimento(tipoDoEstorno(tipo))).toBe(0);
    }
  });
});

describe("quantidade", () => {
  it("conta as casas ignorando zero a direita", () => {
    // "2.500" em KG com 3 casas e o mesmo que "2,5", e recusar seria recusar o
    // que a propria balanca imprime.
    expect(casasUsadas("2.500")).toBe(1);
    expect(casasUsadas("2")).toBe(0);
    expect(casasUsadas("0.001")).toBe(3);
  });

  it("a unidade decide o que cabe", () => {
    // Peca vendida em "UN" nao tem meia peca. Sem esta regra, 0,5 peca entra
    // numa importacao e a contagem nunca mais fecha.
    expect(cabeNaUnidade("3", 0)).toBe(true);
    expect(cabeNaUnidade("3.5", 0)).toBe(false);
    expect(cabeNaUnidade("2.500", 1)).toBe(true);
    expect(cabeNaUnidade("2.5001", 3)).toBe(false);
    expect(cabeNaUnidade("abc", 3)).toBe(false);
  });

  it("soma e subtrai sem passar por ponto flutuante", () => {
    // `0.1 + 0.2` em `number` da 0.30000000000000004. Num estoque essa
    // diferenca vira contagem que nao fecha por um milesimo.
    expect(somar("0.1", "0.2")).toBe("0.3");
    expect(somar("10", "-4")).toBe("6");
    expect(subtrair("10", "4")).toBe("6");
    expect(subtrair("1", "1.000")).toBe("0");
    expect(somar("0.0000001", "0.0000002")).toBe("0.0000003");
  });

  it("compara pelo NUMERO, e nao pelo texto", () => {
    // "10.0" e "10" sao o mesmo saldo. Comparar texto diria que nao, e a
    // reconciliacao acusaria divergencia onde nao ha.
    expect(saoIguais("10.0", "10")).toBe(true);
    expect(saoIguais("10.000000", "10")).toBe(true);
    expect(comparar("9.9", "10")).toBe(-1);
    expect(comparar("10.1", "10")).toBe(1);
    expect(comparar("-1", "0")).toBe(-1);
  });
});
