import { describe, expect, it } from "vitest";
import {
  FORMAS_DE_PAGAMENTO,
  FORMAS_EM_ESPECIE,
  aceitaMovimento,
  afetaGaveta,
  conferirCaixa,
  ehEntrada,
  exigeJustificativa,
  faltaPagar,
  trocoDe,
} from "./caixa.js";

/**
 * O caixa, e a conta que da sentido ao modulo.
 *
 * O que estes casos protegem e a CONFERENCIA. Um PDV que erra o esperado nao
 * produz erro nenhum: produz um operador acusado de uma falta que nao existe,
 * ou uma falta real que passa despercebida - e as duas custam a mesma coisa,
 * que e a confianca de quem trabalha no balcao.
 */

describe("o que mexe na gaveta", () => {
  it("só o dinheiro", () => {
    // Contar cartao e pix na conferencia faria toda sessao fechar com sobra do
    // valor exato das vendas eletronicas, e o operador procuraria por horas um
    // dinheiro que nunca esteve ali.
    expect(afetaGaveta("cash")).toBe(true);
    for (const forma of FORMAS_DE_PAGAMENTO.filter((f) => f !== "cash")) {
      expect(afetaGaveta(forma)).toBe(false);
    }
  });

  it("a lista derivada concorda com a função que a originou", () => {
    for (const forma of FORMAS_DE_PAGAMENTO) {
      expect(FORMAS_EM_ESPECIE.includes(forma)).toBe(afetaGaveta(forma));
    }
  });

  it("suprimento soma, sangria subtrai", () => {
    expect(ehEntrada("supply")).toBe(true);
    expect(ehEntrada("withdrawal")).toBe(false);
  });

  it("só a sessão aberta aceita movimento", () => {
    expect(aceitaMovimento("open")).toBe(true);
    expect(aceitaMovimento("closed")).toBe(false);
  });
});

describe("o troco", () => {
  it("é o que sobra do dinheiro depois de cobrir o total", () => {
    expect(trocoDe([{ forma: "cash", valor: "50" }], "32.50")).toBe("17.500000");
  });

  it("é zero quando o dinheiro cobre exatamente", () => {
    expect(trocoDe([{ forma: "cash", valor: "32.50" }], "32.50")).toBe("0.000000");
  });

  it("não existe em pagamento eletrônico", () => {
    // Ninguem passa cartao de 50 numa compra de 30 e recebe 20 de volta -
    // aceitar isso produziria uma sangria silenciosa que nao aparece em
    // movimento nenhum.
    expect(() => trocoDe([{ forma: "debit", valor: "50" }], "30")).toThrow(/não devolvem troco/);
    expect(() => trocoDe([{ forma: "pix", valor: "50" }], "30")).toThrow(/não devolvem troco/);
  });

  it("no pagamento misto, só o dinheiro gera troco", () => {
    // Trinta no cartao e vinte em dinheiro numa compra de quarenta: o troco e
    // dez, e nao trinta.
    expect(
      trocoDe(
        [
          { forma: "debit", valor: "30" },
          { forma: "cash", valor: "20" },
        ],
        "40",
      ),
    ).toBe("10.000000");
  });

  it("dinheiro insuficiente não vira troco negativo", () => {
    expect(trocoDe([{ forma: "cash", valor: "20" }], "50")).toBe("0.000000");
  });
});

describe("o que falta pagar", () => {
  it("soma todas as formas", () => {
    expect(
      faltaPagar(
        [
          { forma: "cash", valor: "20" },
          { forma: "pix", valor: "15" },
        ],
        "50",
      ),
    ).toBe("15.000000");
  });

  it("é zero quando cobre ou passa", () => {
    expect(faltaPagar([{ forma: "cash", valor: "50" }], "50")).toBe("0.000000");
    expect(faltaPagar([{ forma: "cash", valor: "100" }], "50")).toBe("0.000000");
  });
});

describe("a conferência do caixa", () => {
  it("soma o que entrou e desconta o que saiu", () => {
    const c = conferirCaixa({
      abertura: "100",
      vendasEmEspecie: "500",
      vendasEletronicas: "800",
      suprimentos: "50",
      sangrias: "300",
      trocos: "0",
      contado: "350",
    });
    // 100 + 500 + 50 - 300 = 350.
    expect(c.esperado).toBe("350.000000");
    expect(c.diferenca).toBe("0.000000");
  });

  it("NÃO conta a venda eletrônica no esperado", () => {
    // O caso que reprova quem somar tudo: 800 em cartao nao estao na gaveta.
    const c = conferirCaixa({
      abertura: "100",
      vendasEmEspecie: "0",
      vendasEletronicas: "800",
      suprimentos: "0",
      sangrias: "0",
      trocos: "0",
      contado: "100",
    });
    expect(c.esperado).toBe("100.000000");
    expect(c.diferenca).toBe("0.000000");
  });

  it("desconta o TROCO, que sai da gaveta sem ser sangria", () => {
    // A linha que mais se esquece. Sem descontá-la, toda sessao fecharia com
    // falta exatamente igual ao troco do dia, e o operador seria acusado de um
    // dinheiro que devolveu ao cliente na frente de todo mundo.
    const c = conferirCaixa({
      abertura: "100",
      vendasEmEspecie: "500",
      vendasEletronicas: "0",
      suprimentos: "0",
      sangrias: "0",
      trocos: "80",
      contado: "520",
    });
    expect(c.esperado).toBe("520.000000");
    expect(c.diferenca).toBe("0.000000");
  });

  it("falta aparece como diferença negativa, e sobra como positiva", () => {
    const falta = conferirCaixa({
      abertura: "100",
      vendasEmEspecie: "0",
      vendasEletronicas: "0",
      suprimentos: "0",
      sangrias: "0",
      trocos: "0",
      contado: "90",
    });
    expect(falta.diferenca).toBe("-10.000000");

    const sobra = conferirCaixa({
      abertura: "100",
      vendasEmEspecie: "0",
      vendasEletronicas: "0",
      suprimentos: "0",
      sangrias: "0",
      trocos: "0",
      contado: "110",
    });
    expect(sobra.diferenca).toBe("10.000000");
  });

  it("sem contagem, a diferença não existe - e não é zero", () => {
    // Zero diria "conferido e bateu"; `null` diz "ainda nao conferido". Uma
    // sessao aberta mostrada como diferenca zero passaria por caixa fechado
    // certinho num relatorio de fim de dia.
    const c = conferirCaixa({
      abertura: "100",
      vendasEmEspecie: "500",
      vendasEletronicas: "0",
      suprimentos: "0",
      sangrias: "0",
      trocos: "0",
    });
    expect(c.esperado).toBe("600.000000");
    expect(c.contado).toBeNull();
    expect(c.diferenca).toBeNull();
  });

  it("fecha para qualquer sorteio - a metade adversária", () => {
    // A invariante: o esperado e SEMPRE a soma das entradas menos a das saidas,
    // e a diferenca e sempre contado menos esperado. Sorteia os seis valores e
    // confere pela definicao, com aritmetica independente da implementacao.
    let semente = 20260825;
    const sorteio = () => {
      semente = (semente * 1103515245 + 12345) % 2147483648;
      return semente / 2147483648;
    };
    const valor = () => (Math.floor(sorteio() * 1_000_00) / 100).toFixed(2);

    for (let caso = 0; caso < 300; caso += 1) {
      const entrada = {
        abertura: valor(),
        vendasEmEspecie: valor(),
        vendasEletronicas: valor(),
        suprimentos: valor(),
        sangrias: valor(),
        trocos: valor(),
        contado: valor(),
      };
      const c = conferirCaixa(entrada);

      const esperadoEmCentavos =
        Math.round(Number(entrada.abertura) * 100) +
        Math.round(Number(entrada.vendasEmEspecie) * 100) +
        Math.round(Number(entrada.suprimentos) * 100) -
        Math.round(Number(entrada.sangrias) * 100) -
        Math.round(Number(entrada.trocos) * 100);

      expect(Math.round(Number(c.esperado) * 100)).toBe(esperadoEmCentavos);
      expect(Math.round(Number(c.diferenca) * 100)).toBe(
        Math.round(Number(entrada.contado) * 100) - esperadoEmCentavos,
      );
      // A venda eletronica NUNCA entra no esperado - por mais alta que seja.
      expect(c.vendasEletronicas).toBe(`${Number(entrada.vendasEletronicas).toFixed(2)}0000`);
    }
  });
});

describe("a justificativa da diferença", () => {
  it("é exigida acima da tolerância, nos dois sentidos", () => {
    expect(exigeJustificativa("-5", "2")).toBe(true);
    expect(exigeJustificativa("5", "2")).toBe(true);
    expect(exigeJustificativa("1", "2")).toBe(false);
    expect(exigeJustificativa("-1", "2")).toBe(false);
  });

  it("na tolerância exata, não exige", () => {
    expect(exigeJustificativa("2", "2")).toBe(false);
  });

  it("tolerância zero exige justificativa de qualquer diferença", () => {
    expect(exigeJustificativa("0.01", "0")).toBe(true);
    expect(exigeJustificativa("0", "0")).toBe(false);
  });
});
