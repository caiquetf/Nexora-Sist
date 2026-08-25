import { describe, expect, it } from "vitest";
import {
  ESTADOS_DA_VENDA,
  aceitaEdicao,
  baixouEstoque,
  destinosDe,
  ehFinal,
  podeIrPara,
  reservaEstoque,
  type EstadoDaVenda,
} from "./estado.js";
import { comissaoDaVenda, somarDecimais, totaisDoDocumento, totalDoItem } from "./totais.js";

describe("o ciclo de vida da venda", () => {
  it("o orcamento vira pedido ou morre, e nada mais", () => {
    expect(podeIrPara("quote", "confirmed")).toBe(true);
    expect(podeIrPara("quote", "cancelled")).toBe(true);
    // Pular do orcamento para a venda saltaria a reserva: a mercadoria sairia
    // sem nunca ter sido separada para este cliente.
    expect(podeIrPara("quote", "fulfilled")).toBe(false);
    expect(podeIrPara("quote", "returned")).toBe(false);
  });

  it("o que ja saiu so volta por devolucao", () => {
    expect(podeIrPara("fulfilled", "returned")).toBe(true);
    // Cancelar o que ja saiu deixaria a mercadoria fora do estoque e o
    // documento dizendo que a venda nunca aconteceu.
    expect(podeIrPara("fulfilled", "cancelled")).toBe(false);
  });

  it("estado final e final: reabrir apagaria a razao de ter sido fechado", () => {
    expect(ehFinal("cancelled")).toBe(true);
    expect(ehFinal("returned")).toBe(true);
    expect(destinosDe("cancelled")).toHaveLength(0);
    expect(destinosDe("returned")).toHaveLength(0);
  });

  it("nenhuma transicao aponta para um estado que nao existe", () => {
    // O dia em que alguem acrescentar um estado sem declarar as transicoes,
    // este caso e o que avisa.
    for (const estado of ESTADOS_DA_VENDA) {
      for (const destino of destinosDe(estado)) {
        expect(ESTADOS_DA_VENDA).toContain(destino);
      }
    }
  });

  it("so a proposta aceita edicao", () => {
    // Editar um pedido confirmado mudaria o que o cliente aceitou; editar uma
    // venda mudaria o que ja saiu do deposito.
    expect(aceitaEdicao("quote")).toBe(true);
    for (const estado of ESTADOS_DA_VENDA.filter((e) => e !== "quote")) {
      expect(aceitaEdicao(estado as EstadoDaVenda)).toBe(false);
    }
  });

  it("reserva e baixa sao momentos DIFERENTES", () => {
    // Confundir os dois faria o estoque sair no aceite do orcamento, antes de
    // a mercadoria ter ido a lugar nenhum.
    expect(reservaEstoque("confirmed")).toBe(true);
    expect(baixouEstoque("confirmed")).toBe(false);
    expect(reservaEstoque("fulfilled")).toBe(false);
    expect(baixouEstoque("fulfilled")).toBe(true);
  });
});

describe("somar decimais", () => {
  it("nao acumula o erro que o ponto flutuante acumula", () => {
    // Em `number` esta soma da 9007199254.740995: o valor exato nao cabe num
    // double, e o erro aparece na SEXTA casa - a mesma escala em que o banco
    // guarda quantidade e dinheiro. `toFixed(6)` nao salva, porque arredonda um
    // numero que ja esta errado.
    expect(somarDecimais(["9007199254.740993", "0.000001"])).toBe("9007199254.740994");
    const emFloat = [9007199254.740993, 0.000001].reduce((t, v) => t + v, 0).toFixed(6);
    expect(emFloat).not.toBe("9007199254.740994");
  });

  it("soma as quantidades fracionadas do dia a dia", () => {
    expect(somarDecimais(["0.1", "0.2", "0.3"])).toBe("0.600000");
    expect(somarDecimais([])).toBe("0.000000");
    expect(somarDecimais(["10", "-3.5"])).toBe("6.500000");
  });

  it("recusa texto que nao e decimal, em vez de devolver NaN", () => {
    expect(() => somarDecimais(["1", "cinco"])).toThrow(RangeError);
  });
});

describe("a conta do documento", () => {
  it("multiplica sem passar por ponto flutuante", () => {
    // `0.1 * 3` em `number` da 0.30000000000000004. Numa nota, essa diferenca e
    // o centavo que ninguem consegue explicar para o cliente.
    expect(totalDoItem({ quantity: "3", unitPrice: "0.1" })).toBe("0.300000");
    expect(totalDoItem({ quantity: "2.5", unitPrice: "19.90" })).toBe("49.750000");
    expect(totalDoItem({ quantity: "10", unitPrice: "9.99", discount: "0.90" })).toBe("99.000000");
  });

  it("desconto maior que a linha e recusado", () => {
    // Nao e desconto: e digitacao errada que viraria credito ao cliente sem
    // ninguem ter decidido isso.
    expect(() => totalDoItem({ quantity: "1", unitPrice: "10", discount: "11" })).toThrow(
      /desconto/,
    );
  });

  it("soma os itens, aplica desconto, acrescimo e frete - nesta ordem", () => {
    const totais = totaisDoDocumento(
      [
        { quantity: "2", unitPrice: "50" },
        { quantity: "1", unitPrice: "30", discount: "5" },
      ],
      { discount: "10", addition: "2", freight: "15" },
    );
    expect(totais.itemsTotal).toBe("125.000000");
    // 125 - 10 + 2 + 15
    expect(totais.total).toBe("132.000000");
  });

  it("o frete NAO e comido pelo desconto da mercadoria", () => {
    // Frete e custo de terceiro que passa pela empresa. Descontar sobre ele
    // seria dar desconto no trabalho da transportadora.
    const semFrete = totaisDoDocumento([{ quantity: "1", unitPrice: "100" }], { discount: "20" });
    const comFrete = totaisDoDocumento([{ quantity: "1", unitPrice: "100" }], {
      discount: "20",
      freight: "30",
    });
    expect(Number(comFrete.total) - Number(semFrete.total)).toBeCloseTo(30, 6);
  });

  it("desconto maior que os itens e recusado", () => {
    expect(() =>
      totaisDoDocumento([{ quantity: "1", unitPrice: "10" }], { discount: "11" }),
    ).toThrow(/desconto/);
  });

  it("a comissao nao incide sobre o frete", () => {
    // Pagar comissao sobre frete e pagar o vendedor pelo servico da
    // transportadora - e o valor sobe sozinho quando o cliente mora longe.
    const totais = totaisDoDocumento([{ quantity: "1", unitPrice: "1000" }], { freight: "500" });
    expect(comissaoDaVenda(totais, "10")).toBe("100.000000");
  });

  it("a comissao desconta o desconto, e soma o acrescimo", () => {
    const totais = totaisDoDocumento([{ quantity: "1", unitPrice: "1000" }], {
      discount: "100",
      addition: "50",
    });
    // 10% de (1000 - 100 + 50)
    expect(comissaoDaVenda(totais, "10")).toBe("95.000000");
  });
});
