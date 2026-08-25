import { describe, expect, it } from "vitest";
import { paraInteiro, paraTexto } from "@nexora/core";
import {
  ESTADOS_DA_COMPRA,
  ESTADOS_QUE_RECEBEM,
  aceitaEdicao,
  aceitaRecebimento,
  destinosDe,
  destinosManuais,
  ehEstadoDeRecebimento,
  ehFinal,
  podeIrPara,
  type EstadoDaCompra,
} from "./estado.js";
import { custoDeAquisicao, ratearProporcional, totalDaCompra, totalDoItem } from "./custo.js";
import { gerarParcelas, parcelasDaCondicao, somarDias } from "./parcelas.js";

describe("o ciclo de vida da compra", () => {
  it("recusa a transicao que ninguem previu, em vez de cair no caso mais proximo", () => {
    expect(podeIrPara("quote", "received")).toBe(false);
    expect(podeIrPara("received", "ordered")).toBe(false);
    expect(podeIrPara("cancelled", "ordered")).toBe(false);
    expect(podeIrPara("quote", "partially_received")).toBe(false);
  });

  it("todo estado esta na tabela de transicoes", () => {
    // Sem isto, um estado novo acrescentado a lista sem entrada na tabela
    // estouraria em tempo de execucao, na primeira transicao que o tocasse.
    for (const estado of ESTADOS_DA_COMPRA) {
      expect(Array.isArray(destinosDe(estado))).toBe(true);
    }
  });

  it("todo destino da tabela e um estado que existe", () => {
    // A metade adversaria da conferencia acima: uma tabela completa que aponta
    // para um estado inexistente passaria naquela e quebraria aqui.
    for (const estado of ESTADOS_DA_COMPRA) {
      for (const destino of destinosDe(estado)) {
        expect(ESTADOS_DA_COMPRA).toContain(destino);
      }
    }
  });

  it("nenhum destino MANUAL e um estado de recebimento", () => {
    // A regra inteira do modulo: recebimento nao se pede, se registra. Se um
    // destino de recebimento vazar para a lista manual, a API aceitaria marcar
    // "recebido" sem mercadoria nenhuma ter entrado.
    for (const estado of ESTADOS_DA_COMPRA) {
      for (const destino of destinosManuais(estado)) {
        expect(ehEstadoDeRecebimento(destino)).toBe(false);
      }
    }
    expect(destinosManuais("ordered")).toEqual(["cancelled"]);
  });

  it("a lista derivada concorda com a funcao que a originou", () => {
    for (const estado of ESTADOS_DA_COMPRA) {
      expect(ESTADOS_QUE_RECEBEM.includes(estado)).toBe(aceitaRecebimento(estado));
    }
  });

  it("so a cotacao aceita edicao, e so os finais nao tem saida", () => {
    expect(aceitaEdicao("quote")).toBe(true);
    expect(aceitaEdicao("ordered")).toBe(false);
    expect(ehFinal("received")).toBe(true);
    expect(ehFinal("cancelled")).toBe(true);
    expect(ehFinal("partially_received")).toBe(false);
  });

  it("cancelar continua possivel depois de um recebimento parcial", () => {
    // Cancelar o SALDO e caso real: o fornecedor mandou metade e avisou que nao
    // manda o resto. O que ja entrou nao volta por cancelamento.
    expect(podeIrPara("partially_received", "cancelled")).toBe(true);
  });
});

describe("o rateio", () => {
  const soma = (v: readonly bigint[]) => v.reduce((a, b) => a + b, 0n);

  it("fecha exatamente quando a divisao nao e exata", () => {
    // Dez reais entre tres pesos iguais nao tem divisao exata em escala
    // nenhuma. Sem a distribuicao do residuo, a soma daria 9,999999 - e este
    // caso e o que reprova quem apagar essa parte.
    const partes = ratearProporcional(paraInteiro("10"), [1n, 1n, 1n]);
    expect(soma(partes)).toBe(paraInteiro("10"));
    expect(partes.map(paraTexto)).toEqual(["3.333334", "3.333333", "3.333333"]);
  });

  it("da mais a quem tem o maior resto, e nao a ultima linha", () => {
    // Com [3, 1, 1] o primeiro peso tem o maior resto. Uma implementacao que
    // jogasse a sobra na ultima linha passaria no teste de soma e falharia aqui.
    const partes = ratearProporcional(100n, [3n, 1n, 1n]);
    expect(soma(partes)).toBe(100n);
    expect(partes).toEqual([60n, 20n, 20n]);
    const outras = ratearProporcional(10n, [1n, 1n, 1n]);
    expect(outras).toEqual([4n, 3n, 3n]);
  });

  it("e determinista: a mesma entrada da sempre a mesma saida", () => {
    // Dois recebimentos identicos precisam gravar custos identicos. Um empate
    // desfeito por ordem instavel faria dois lancamentos iguais divergirem.
    const uma = ratearProporcional(1000n, [7n, 7n, 7n, 7n]);
    for (let i = 0; i < 20; i += 1) {
      expect(ratearProporcional(1000n, [7n, 7n, 7n, 7n])).toEqual(uma);
    }
  });

  it("fecha com montante NEGATIVO - o desconto do documento", () => {
    const partes = ratearProporcional(paraInteiro("-10"), [1n, 1n, 1n]);
    expect(soma(partes)).toBe(paraInteiro("-10"));
    expect(partes.every((p) => p <= 0n)).toBe(true);
  });

  it("fecha para qualquer sorteio - a metade adversaria", () => {
    // Gerador simples e com semente fixa: um teste de propriedade que nao
    // reproduz e um teste que ninguem consegue depurar quando falha.
    let semente = 20260825;
    const sorteio = () => {
      semente = (semente * 1103515245 + 12345) % 2147483648;
      return semente / 2147483648;
    };

    for (let caso = 0; caso < 400; caso += 1) {
      const linhas = 1 + Math.floor(sorteio() * 12);
      const pesos = Array.from({ length: linhas }, () => BigInt(Math.floor(sorteio() * 1_000_000)));
      if (pesos.every((p) => p === 0n)) pesos[0] = 1n;
      const montante = BigInt(Math.floor((sorteio() - 0.5) * 2_000_000));

      const partes = ratearProporcional(montante, pesos);
      // A invariante que a fase inteira depende: nem uma unidade a mais, nem
      // uma a menos.
      expect(soma(partes)).toBe(montante);
      expect(partes).toHaveLength(linhas);
    }
  });

  it("recusa o que nao da para ratear, em vez de devolver zero", () => {
    expect(() => ratearProporcional(100n, [])).toThrow(/não há linhas/);
    expect(() => ratearProporcional(100n, [0n, 0n])).toThrow(/soma dos pesos é zero/);
    expect(() => ratearProporcional(100n, [1n, -1n])).toThrow(/peso negativo/);
  });

  it("zero rateado nao inventa centavo para ninguem", () => {
    expect(ratearProporcional(0n, [5n, 3n, 1n])).toEqual([0n, 0n, 0n]);
  });
});

describe("o custo de aquisicao", () => {
  it("poe o frete no item mais caro, na proporcao do valor", () => {
    const custos = custoDeAquisicao(
      [
        { quantity: "1", total: "300" },
        { quantity: "1", total: "100" },
      ],
      { freight: "40" },
    );
    expect(custos[0]!.rateio).toBe("30.000000");
    expect(custos[1]!.rateio).toBe("10.000000");
    expect(custos[0]!.custoTotal).toBe("330.000000");
    expect(custos[1]!.custoTotal).toBe("110.000000");
  });

  it("a soma dos custos fecha com o total do documento", () => {
    const linhas = [
      { quantity: "3", total: "33.33" },
      { quantity: "7", total: "11.11" },
      { quantity: "1", total: "5.55" },
    ];
    const extras = { freight: "17.77", insurance: "2.22", otherCosts: "1.11", discount: "3.33" };
    const custos = custoDeAquisicao(linhas, extras);
    const totais = totalDaCompra(linhas, extras);

    const somaDosCustos = custos.reduce((t, c) => t + paraInteiro(c.custoTotal), 0n);
    expect(paraTexto(somaDosCustos)).toBe(totais.total);
  });

  it("rateia por QUANTIDADE quando a mercadoria vale zero", () => {
    // Bonificacao: o fornecedor nao cobra a mercadoria e cobra o frete. Ratear
    // por valor seria divisao por zero, e devolver zero faria o custo da
    // bonificacao desaparecer - mercadoria entrando no estoque de graca.
    const custos = custoDeAquisicao(
      [
        { quantity: "3", total: "0" },
        { quantity: "1", total: "0" },
      ],
      { freight: "40" },
    );
    expect(custos[0]!.custoTotal).toBe("30.000000");
    expect(custos[1]!.custoTotal).toBe("10.000000");
  });

  it("o custo unitario divide o total pela quantidade", () => {
    const [custo] = custoDeAquisicao([{ quantity: "4", total: "100" }], { freight: "20" });
    expect(custo!.custoTotal).toBe("120.000000");
    expect(custo!.custoUnitario).toBe("30.000000");
  });

  it("recusa o desconto que deixaria um custo negativo", () => {
    expect(() =>
      custoDeAquisicao(
        [
          { quantity: "1", total: "0" },
          { quantity: "1", total: "0" },
        ],
        { discount: "10" },
      ),
    ).toThrow(/custo de um item negativo/);
  });

  it("recusa o desconto maior que os itens no total do documento", () => {
    expect(() => totalDaCompra([{ quantity: "1", total: "10" }], { discount: "11" })).toThrow(
      /desconto é maior/,
    );
  });

  it("o frete ENTRA no total da compra - ao contrario da venda", () => {
    const totais = totalDaCompra([{ quantity: "1", total: "100" }], {
      freight: "10",
      insurance: "5",
      otherCosts: "2",
      discount: "7",
    });
    expect(totais.total).toBe("110.000000");
  });

  it("a linha nao aceita desconto maior que ela mesma", () => {
    expect(() => totalDoItem({ quantity: "2", unitPrice: "10", discount: "30" })).toThrow(
      /desconto do item/,
    );
    expect(totalDoItem({ quantity: "2", unitPrice: "10", discount: "5" })).toBe("15.000000");
  });
});

describe("a condicao de pagamento", () => {
  it("le a notacao que o comprador usa", () => {
    expect(parcelasDaCondicao("30/60/90")).toEqual([30, 60, 90]);
    expect(parcelasDaCondicao("30")).toEqual([30]);
    expect(parcelasDaCondicao("0")).toEqual([0]);
  });

  it("condicao ausente e a vista, e nao erro", () => {
    expect(parcelasDaCondicao(null)).toEqual([0]);
    expect(parcelasDaCondicao("")).toEqual([0]);
    expect(parcelasDaCondicao("   ")).toEqual([0]);
  });

  it("recusa o texto que viraria NaN em vez de deixa-lo atravessar", () => {
    // `Number("trinta")` e NaN, e NaN passa por toda comparacao sem reclamar.
    expect(() => parcelasDaCondicao("30/trinta")).toThrow(/inválida/);
    expect(() => parcelasDaCondicao("30/-60")).toThrow(/inválida/);
    expect(() => parcelasDaCondicao("30.5")).toThrow(/inválida/);
    expect(() => parcelasDaCondicao("30//60")).toThrow(/inválida/);
    expect(() => parcelasDaCondicao("99999")).toThrow(/prazo inválido/);
  });

  it("recusa os prazos em ordem invertida", () => {
    expect(() => parcelasDaCondicao("90/60/30")).toThrow(/ordem crescente/);
  });

  it("as parcelas somam exatamente o total", () => {
    const parcelas = gerarParcelas("100", "30/60/90", "2026-08-25");
    const soma = parcelas.reduce((t, p) => t + paraInteiro(p.valor), 0n);
    expect(paraTexto(soma)).toBe("100.000000");
    // A sobra vai para a PRIMEIRA parcela: a entrada absorve a diferenca.
    expect(parcelas[0]!.valor).toBe("33.333334");
    expect(parcelas[2]!.valor).toBe("33.333333");
  });

  it("os vencimentos contam a partir da emissao, em UTC", () => {
    const parcelas = gerarParcelas("300", "30/60/90", "2026-08-25");
    expect(parcelas.map((p) => p.vencimento)).toEqual(["2026-09-24", "2026-10-24", "2026-11-23"]);
  });

  it("nao recua um dia por causa do fuso", () => {
    // O defeito classico: `setDate` no fuso local em qualquer lugar a oeste de
    // Greenwich - o Brasil inteiro - faz a data andar para tras.
    expect(somarDias("2026-03-01", 0)).toBe("2026-03-01");
    expect(somarDias("2026-01-01", 365)).toBe("2027-01-01");
    // Ano bissexto: 2028 tem 29 de fevereiro.
    expect(somarDias("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("recusa a data que viraria Invalid Date", () => {
    expect(() => somarDias("2026-02-30", 1)).toThrow(/inexistente/);
    expect(() => somarDias("25/08/2026", 1)).toThrow(/data inválida/);
    expect(() => somarDias("2026-08-25", Number.NaN)).toThrow(/prazo inválido/);
  });

  it("numera as parcelas para a descricao do titulo", () => {
    const parcelas = gerarParcelas("90", "0/30", "2026-08-25");
    expect(parcelas.map((p) => p.numero)).toEqual([1, 2]);
    expect(parcelas[0]!.vencimento).toBe("2026-08-25");
  });
});
