import { describe, expect, it } from "vitest";
import {
  encerrado,
  ESTADOS_DO_PEDIDO,
  motivoDeNaoPoder,
  MOTIVOS_DE_RECUSA,
  podeIrPara,
  ROTULO_DO_MOTIVO,
  seguraEstoque,
  TRANSICOES,
  type EstadoDoPedido,
} from "./pedido.js";

describe("o ciclo do pedido externo", () => {
  it("do recebido saem os tres caminhos, e so eles", () => {
    expect([...TRANSICOES.recebido].sort()).toEqual(["aceito", "cancelado", "recusado"]);
  });

  /**
   * A ausencia que define o desenho: de `aceito` nao sai nada.
   *
   * Depois do aceite quem tem estado e a VENDA. Um pedido de loja que
   * continuasse mudando seria um segundo lugar afirmando a situacao do mesmo
   * negocio, e no dia em que os dois discordassem ninguem saberia qual vale.
   */
  it("aceito e terminal: quem manda dali em diante e a venda", () => {
    expect(TRANSICOES.aceito).toEqual([]);
    expect(podeIrPara("aceito", "cancelado")).toBe(false);
    expect(podeIrPara("aceito", "recusado")).toBe(false);
  });

  it("recusado e cancelado nao reabrem", () => {
    expect(encerrado("recusado")).toBe(true);
    expect(encerrado("cancelado")).toBe(true);
  });

  it("nenhum estado volta para recebido", () => {
    for (const estado of ESTADOS_DO_PEDIDO) {
      expect(podeIrPara(estado, "recebido")).toBe(false);
    }
  });

  it("a tabela cobre todos os estados: um estado novo sem transicao nao passa", () => {
    for (const estado of ESTADOS_DO_PEDIDO) {
      expect(TRANSICOES[estado]).toBeDefined();
    }
    expect(Object.keys(TRANSICOES).sort()).toEqual([...ESTADOS_DO_PEDIDO].sort());
  });

  it("toda transicao declarada aponta para um estado que existe", () => {
    for (const destinos of Object.values(TRANSICOES)) {
      for (const destino of destinos) {
        expect(ESTADOS_DO_PEDIDO).toContain(destino);
      }
    }
  });
});

describe("a frase de recusa diz o caminho, e nao apenas o nao", () => {
  it("o aceito manda para a devolucao, no lugar certo", () => {
    const frase = motivoDeNaoPoder("aceito", "cancelado");
    expect(frase).toContain("devolução");
    expect(frase).toContain("Vendas");
  });

  it("o recusado explica que nao reabre", () => {
    expect(motivoDeNaoPoder("recusado", "aceito")).toContain("não é reaberto");
  });

  it("transicao valida nao produz frase", () => {
    expect(motivoDeNaoPoder("recebido", "aceito")).toBeNull();
  });

  it("toda transicao invalida tem frase, e nenhuma valida tem", () => {
    for (const de of ESTADOS_DO_PEDIDO) {
      for (const para of ESTADOS_DO_PEDIDO) {
        const frase = motivoDeNaoPoder(de, para);
        if (podeIrPara(de, para)) expect(frase).toBeNull();
        else expect(frase).toBeTruthy();
      }
    }
  });
});

describe("quem segura estoque", () => {
  /**
   * Contar o aceito junto com a venda somaria a mesma peca duas vezes, e a loja
   * anunciaria menos do que tem: prateleira cheia, vitrine dizendo "esgotado".
   */
  it("so o recebido segura; o aceito ja e responsabilidade da venda", () => {
    expect(seguraEstoque("recebido")).toBe(true);
    expect(seguraEstoque("aceito")).toBe(false);
  });

  it("recusado e cancelado devolvem o estoque para a vitrine", () => {
    expect(seguraEstoque("recusado")).toBe(false);
    expect(seguraEstoque("cancelado")).toBe(false);
  });

  it("exatamente um estado segura estoque", () => {
    const seguram = ESTADOS_DO_PEDIDO.filter((e: EstadoDoPedido) => seguraEstoque(e));
    expect(seguram).toEqual(["recebido"]);
  });
});

describe("os motivos de recusa", () => {
  it("sao fechados, para que a pergunta tenha resposta", () => {
    expect(MOTIVOS_DE_RECUSA.length).toBeGreaterThan(1);
  });

  it("todo motivo tem rotulo, e nenhum rotulo sobra", () => {
    expect(Object.keys(ROTULO_DO_MOTIVO).sort()).toEqual([...MOTIVOS_DE_RECUSA].sort());
  });
});
