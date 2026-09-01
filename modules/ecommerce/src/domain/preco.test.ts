import { describe, expect, it } from "vitest";
import {
  confereComOCanal,
  precoDoAnuncio,
  publicavel,
  totalDoPedido,
  totalDosItens,
} from "./preco.js";

describe("de onde sai o preco do anuncio", () => {
  it("o preco do anuncio vence o de tabela", () => {
    expect(precoDoAnuncio("120.00", "100.00")).toBe("120.00");
  });

  it("sem preco no anuncio, cai para a tabela do cadastro", () => {
    expect(precoDoAnuncio(null, "100.00")).toBe("100.00");
  });

  it("string vazia conta como ausencia, e nao como preco zero", () => {
    // Um formulario devolve "" quando o campo nao foi preenchido. Trata-lo como
    // valor faria o anuncio sair a R$ 0,00.
    expect(precoDoAnuncio("", "100.00")).toBe("100.00");
  });

  it("sem preco em lugar nenhum, nao ha preco", () => {
    expect(precoDoAnuncio(null, null)).toBeNull();
  });
});

describe("o que e publicavel", () => {
  /**
   * O cadastro permite produto sem preco de proposito - insumo, brinde, item de
   * uso interno. Publicar um deles mostraria "R$ 0,00" na vitrine, e alguem
   * compraria.
   */
  it("produto sem preco nao vai para a vitrine", () => {
    expect(publicavel(null)).toBe(false);
    expect(publicavel("")).toBe(false);
  });

  it("preco zero tambem nao: zero e um preco, e e o errado", () => {
    expect(publicavel("0")).toBe(false);
    expect(publicavel("0.000000")).toBe(false);
  });

  it("preco negativo nao existe em vitrine", () => {
    expect(publicavel("-10")).toBe(false);
  });

  it("qualquer preco positivo publica, inclusive um centavo", () => {
    expect(publicavel("0.01")).toBe(true);
  });
});

describe("o total do pedido recebido", () => {
  it("soma quantidade vezes preco, menos o desconto da linha", () => {
    const itens = [
      { quantity: "2", unitPrice: "50.00", discount: "0" },
      { quantity: "1", unitPrice: "30.00", discount: "5.00" },
    ];
    expect(totalDosItens(itens)).toBe("125.000000");
  });

  it("soma o frete e subtrai o desconto do pedido", () => {
    const itens = [{ quantity: "1", unitPrice: "100.00", discount: "0" }];
    expect(totalDoPedido(itens, "20.00", "10.00")).toBe("110.000000");
  });

  it("quantidade fracionada nao passa por ponto flutuante", () => {
    const itens = [{ quantity: "0.3", unitPrice: "0.1", discount: "0" }];
    // 0.3 * 0.1 em ponto flutuante da 0.030000000000000006.
    expect(totalDosItens(itens)).toBe("0.030000");
  });

  it("campo vazio de frete e desconto conta como zero, e nao quebra", () => {
    const itens = [{ quantity: "1", unitPrice: "10.00", discount: "" }];
    expect(totalDoPedido(itens, "", "")).toBe("10.000000");
  });
});

describe("a conferencia contra o total que o canal informou", () => {
  it("bate exatamente: passa", () => {
    expect(confereComOCanal("110.000000", "110.00")).toBe(true);
  });

  /**
   * Sem tolerancia de proposito: quem adultera um pedido a caminho nao precisa
   * de mais do que a tolerancia para faze-lo.
   */
  it("um centavo de diferenca NAO passa", () => {
    expect(confereComOCanal("110.000000", "110.01")).toBe(false);
  });

  it("um milionesimo de diferenca tambem nao passa", () => {
    expect(confereComOCanal("110.000000", "110.000001")).toBe(false);
  });

  it("canal que nao informa total nao gera divergencia", () => {
    // Loja propria: o total e nosso, nao ha o que conferir contra.
    expect(confereComOCanal("110.000000", null)).toBe(true);
    expect(confereComOCanal("110.000000", "")).toBe(true);
  });
});
