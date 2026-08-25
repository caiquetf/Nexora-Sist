import { describe, expect, it } from "vitest";
import {
  ESCALA_DO_BANCO,
  dividirDecimais,
  multiplicarDecimais,
  paraInteiro,
  paraTexto,
  somarDecimais,
} from "./decimal6.js";

/**
 * A aritmetica de escala, que dois modulos ja usavam antes de subir para ca.
 *
 * O que estes casos protegem e a fronteira: o que atravessa como texto precisa
 * virar o MESMO inteiro que o banco guardaria, e voltar identico. Um digito
 * perdido aqui vira um centavo que ninguem explica, e vira em toda parte de uma
 * vez - Vendas, Financeiro e Compras somam por estas funcoes.
 */

describe("a conversao de ida e volta", () => {
  it("preserva o valor na escala do banco", () => {
    expect(paraTexto(paraInteiro("12.34"))).toBe("12.340000");
    expect(paraTexto(paraInteiro("0"))).toBe("0.000000");
    expect(paraTexto(paraInteiro("-5.5"))).toBe("-5.500000");
    expect(paraTexto(paraInteiro("1234567.891234"))).toBe("1234567.891234");
  });

  it("trunca alem da sexta casa, e nao arredonda", () => {
    // O banco tambem trunca na conversao para `numeric(18,6)`. Arredondar aqui
    // faria a aplicacao e o banco discordarem no ultimo digito - e a
    // conferencia amigavel passaria enquanto o COMMIT falharia.
    expect(paraTexto(paraInteiro("1.9999999"))).toBe("1.999999");
    expect(paraTexto(paraInteiro("-1.9999999"))).toBe("-1.999999");
  });

  it("aceita o vazio como zero, e recusa o resto", () => {
    // Recusar em vez de devolver NaN: `NaN` atravessa toda comparacao sem
    // reclamar - `NaN < 1` e falso, como `NaN > 1` -, e um campo corrompido
    // viraria zero em silencio no meio de um total.
    expect(paraInteiro("")).toBe(0n);
    expect(paraInteiro("  ")).toBe(0n);
    for (const invalido of ["abc", "1,5", "1.2.3", "R$ 10", "1e5", "--1", "+1"]) {
      expect(() => paraInteiro(invalido)).toThrow(/decimal invalido/);
    }
  });

  it("a escala e a do banco", () => {
    expect(ESCALA_DO_BANCO).toBe(6);
  });
});

describe("as operacoes", () => {
  it("soma sem passar por ponto flutuante", () => {
    // O caso classico: `0.1 + 0.2` em ponto flutuante binario nao e `0.3`.
    expect(somarDecimais(["0.1", "0.2"])).toBe("0.300000");
    expect(somarDecimais([])).toBe("0.000000");
    expect(somarDecimais(["10", "-3.5"])).toBe("6.500000");
    // Cem parcelas de um centavo sao exatamente um real - somar `0.01` cem
    // vezes em `number` da 1.0000000000000007.
    expect(somarDecimais(Array.from({ length: 100 }, () => "0.01"))).toBe("1.000000");
  });

  it("multiplica mantendo a escala", () => {
    expect(multiplicarDecimais("3", "10.5")).toBe("31.500000");
    expect(multiplicarDecimais("0.1", "0.2")).toBe("0.020000");
    expect(multiplicarDecimais("-2", "3")).toBe("-6.000000");
  });

  it("trunca a multiplicacao em direcao a ZERO nos dois sinais", () => {
    // Um truncamento assimetrico faria o mesmo calculo dar resultados
    // diferentes conforme o sinal - e a diferenca apareceria so no estorno.
    expect(multiplicarDecimais("0.0000001", "1")).toBe("0.000000");
    expect(multiplicarDecimais("-0.0000001", "1")).toBe("0.000000");
  });

  it("divide na escala do banco", () => {
    expect(dividirDecimais("120", "4")).toBe("30.000000");
    expect(dividirDecimais("10", "3")).toBe("3.333333");
    expect(dividirDecimais("-10", "4")).toBe("-2.500000");
  });

  it("recusa a divisao por quantidade zero em vez de devolver zero", () => {
    // Nao existe valor unitario sem quantidade, e um zero silencioso viraria um
    // custo de aquisicao zerado que so aparece meses depois, no relatorio de
    // margem - com a margem parecendo excelente.
    expect(() => dividirDecimais("100", "0")).toThrow(/divisão por quantidade zero/);
    expect(() => dividirDecimais("100", "0.0000001")).toThrow(/divisão por quantidade zero/);
  });

  it("propaga a recusa do valor invalido", () => {
    // A metade adversaria: as operacoes nao podem ser uma porta dos fundos por
    // onde o texto invalido entra sem passar pela conferencia.
    expect(() => somarDecimais(["1", "dois"])).toThrow(/decimal invalido/);
    expect(() => multiplicarDecimais("1", "x")).toThrow(/decimal invalido/);
    expect(() => dividirDecimais("x", "1")).toThrow(/decimal invalido/);
  });
});
