import { describe, expect, it } from "vitest";
import {
  atende,
  comprometido,
  disponivelParaVenda,
  faixaDaVitrine,
  faltaPara,
  LIMIAR_DA_VITRINE,
  podeAtenderAgora,
  saldoLivre,
  type Promessas,
} from "./disponibilidade.js";

function promessas(p: Partial<Promessas> = {}): Promessas {
  return {
    saldo: "0",
    reservadoEmVendas: "0",
    pendenteNaLoja: "0",
    reservaDeSeguranca: "0",
    ...p,
  };
}

describe("o que a loja pode anunciar", () => {
  it("sem promessa nenhuma, anuncia o saldo inteiro", () => {
    expect(disponivelParaVenda(promessas({ saldo: "10" }))).toBe("10.000000");
  });

  it("desconta o que ja esta reservado por pedidos de venda", () => {
    expect(disponivelParaVenda(promessas({ saldo: "10", reservadoEmVendas: "3" }))).toBe(
      "7.000000",
    );
  });

  /**
   * O CASO QUE DEFINE O MODULO.
   *
   * Entre o cliente comprar no site e alguem aqui aceitar o pedido, o item nao
   * aparece em Vendas - a venda nao existe ainda. Se este termo sumir, a
   * vitrine continua anunciando as dez unidades enquanto tres ja foram
   * compradas, e a loja vende a mesma peca duas vezes.
   */
  it("desconta o pedido da loja que ainda NAO virou venda", () => {
    expect(disponivelParaVenda(promessas({ saldo: "10", pendenteNaLoja: "3" }))).toBe("7.000000");
  });

  it("as tres promessas somam, e nao se sobrepoem", () => {
    const p = promessas({
      saldo: "10",
      reservadoEmVendas: "2",
      pendenteNaLoja: "3",
      reservaDeSeguranca: "1",
    });
    expect(disponivelParaVenda(p)).toBe("4.000000");
  });

  it("prometido alem do saldo devolve zero, e nunca um numero negativo", () => {
    const p = promessas({ saldo: "2", reservadoEmVendas: "5" });
    expect(disponivelParaVenda(p)).toBe("0.000000");
  });

  it("saldo negativo do deposito tambem devolve zero", () => {
    // Saldo negativo e um fato possivel do estoque (o galpao entregou mais do
    // que tinha registrado). Anuncia-lo como "-3" faria um `if (disponivel)`
    // escrito as pressas responder que ha estoque.
    expect(disponivelParaVenda(promessas({ saldo: "-3" }))).toBe("0.000000");
  });

  it("respeita a escala de seis casas do banco, sem passar por ponto flutuante", () => {
    const p = promessas({ saldo: "0.3", reservadoEmVendas: "0.1" });
    // 0.3 - 0.1 em ponto flutuante binario da 0.19999999999999998.
    expect(disponivelParaVenda(p)).toBe("0.200000");
  });
});

describe("atende a quantidade pedida", () => {
  it("atende exatamente o que resta", () => {
    expect(atende(promessas({ saldo: "5" }), "5")).toBe(true);
  });

  it("recusa uma unidade a mais do que resta", () => {
    expect(atende(promessas({ saldo: "5" }), "5.000001")).toBe(false);
  });

  it("recusa quantidade zero ou negativa, que nao e pedido", () => {
    expect(atende(promessas({ saldo: "5" }), "0")).toBe(false);
    expect(atende(promessas({ saldo: "5" }), "-2")).toBe(false);
  });

  it("a reserva de seguranca de fato impede a venda da ultima peca", () => {
    const p = promessas({ saldo: "1", reservaDeSeguranca: "1" });
    expect(atende(p, "1")).toBe(false);
  });
});

describe("o que a vitrine mostra", () => {
  it("sem estoque diz que nao tem, e diz zero", () => {
    expect(faixaDaVitrine("0")).toEqual({ temEstoque: false, restam: 0 });
  });

  it("pouco estoque mostra o numero, porque ele muda a decisao de quem compra", () => {
    expect(faixaDaVitrine("3")).toEqual({ temEstoque: true, restam: 3 });
  });

  it("no limiar ainda mostra o numero", () => {
    expect(faixaDaVitrine(String(LIMIAR_DA_VITRINE))).toEqual({
      temEstoque: true,
      restam: LIMIAR_DA_VITRINE,
    });
  });

  it("muito estoque nao entrega o giro ao concorrente", () => {
    expect(faixaDaVitrine("500")).toEqual({ temEstoque: true, restam: null });
  });

  it("produto fracionado tem estoque sem afirmar quantos", () => {
    // Meio quilo: dizer "resta 0" seria mentira e "resta 1" tambem.
    expect(faixaDaVitrine("0.5")).toEqual({ temEstoque: true, restam: null });
  });
});

describe("o saldo livre, sem o piso em zero", () => {
  it("igual ao anunciavel enquanto sobra", () => {
    expect(saldoLivre(promessas({ saldo: "10", pendenteNaLoja: "3" }))).toBe("7.000000");
  });

  /**
   * A DIFERENCA QUE JUSTIFICA A SEGUNDA FUNCAO.
   *
   * O piso da vitrine apaga o tamanho do buraco, e e o tamanho do buraco que o
   * aceite precisa. Com piso, saldo 1 e pedido de 3 vira zero - e a conferencia
   * natural, "devolve os 3 e compara", daria 3 >= 3 e aprovaria uma venda de 3
   * pecas com 1 no galpao.
   */
  it("fica NEGATIVO quando se prometeu mais do que existe", () => {
    expect(saldoLivre(promessas({ saldo: "1", pendenteNaLoja: "3" }))).toBe("-2.000000");
    expect(disponivelParaVenda(promessas({ saldo: "1", pendenteNaLoja: "3" }))).toBe("0.000000");
  });
});

describe("o aceite pergunta contra o COMPROMETIDO, e nao contra o pendente", () => {
  it("desconta a venda ja criada e a reserva de seguranca", () => {
    const p = promessas({ saldo: "10", reservadoEmVendas: "3", reservaDeSeguranca: "1" });
    expect(comprometido(p)).toBe("6.000000");
  });

  /**
   * O CASO QUE CORRIGIU O DESENHO.
   *
   * Dois pedidos de 3 com 5 no galpao. Contar o pendente recusaria OS DOIS - a
   * loja diria "sem estoque" com cinco pecas na prateleira e dois clientes
   * esperando. Nenhum dos dois e compromisso ainda; quem aceitar primeiro leva.
   */
  it("outro pedido pendente NAO impede o aceite deste", () => {
    const p = promessas({ saldo: "5", pendenteNaLoja: "6" });
    expect(podeAtenderAgora(p, "3")).toBe(true);
  });

  it("mas a venda ja criada impede: aquela e compromisso", () => {
    const p = promessas({ saldo: "5", reservadoEmVendas: "3" });
    expect(podeAtenderAgora(p, "3")).toBe(false);
  });

  it("recusa 3 unidades com 1 no galpao", () => {
    expect(podeAtenderAgora(promessas({ saldo: "1" }), "3")).toBe(false);
  });

  it("aceita exatamente o que existe", () => {
    expect(podeAtenderAgora(promessas({ saldo: "3" }), "3")).toBe(true);
  });

  it("a reserva de seguranca vale tambem no aceite", () => {
    const p = promessas({ saldo: "3", reservaDeSeguranca: "1" });
    expect(podeAtenderAgora(p, "3")).toBe(false);
  });

  it("quantidade zero nao e pedido", () => {
    expect(podeAtenderAgora(promessas({ saldo: "10" }), "0")).toBe(false);
  });
});

describe("quanto falta, para a frase de recusa", () => {
  it("zero quando cabe", () => {
    expect(faltaPara(promessas({ saldo: "10" }), "3")).toBe("0.000000");
  });

  it("a diferenca quando nao cabe", () => {
    expect(faltaPara(promessas({ saldo: "1" }), "3")).toBe("2.000000");
  });

  it("conta a reserva de seguranca no que falta", () => {
    const p = promessas({ saldo: "3", reservaDeSeguranca: "1" });
    expect(faltaPara(p, "3")).toBe("1.000000");
  });
});
