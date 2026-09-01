import { describe, expect, it } from "vitest";
import {
  atende,
  disponivelParaVenda,
  faixaDaVitrine,
  LIMIAR_DA_VITRINE,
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
