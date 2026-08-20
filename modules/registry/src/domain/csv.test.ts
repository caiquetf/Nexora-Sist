import { describe, expect, it } from "vitest";
import { descobrirSeparador, lerCsv, normalizarCabecalho } from "./csv.js";

/**
 * Leitura de CSV.
 *
 * Cada caso abaixo e um arquivo que chega de verdade de um ERP legado, e que
 * uma leitura com `split(",")` estraga em silencio - o pior modo de falha de um
 * importador, porque o dado entra errado em vez de nao entrar.
 */
describe("leitura de CSV", () => {
  it("le o caso simples", () => {
    const linhas = lerCsv("sku;nome\nP1;Arroz\nP2;Feijao\n");
    expect(linhas).toHaveLength(3);
    expect(linhas[1]!.campos).toEqual(["P1", "Arroz"]);
    expect(linhas[1]!.numero).toBe(2);
  });

  it("mantem o separador que esta DENTRO das aspas", () => {
    // "Refrigerante 2L, sabor cola" e um nome, nao duas colunas.
    const linhas = lerCsv('sku,nome\nP1,"Refrigerante 2L, sabor cola"\n');
    expect(linhas[1]!.campos).toEqual(["P1", "Refrigerante 2L, sabor cola"]);
  });

  it("entende aspas duplicadas como uma aspa literal", () => {
    const linhas = lerCsv('sku;nome\nP1;"Cerveja ""Puro Malte"""\n');
    expect(linhas[1]!.campos).toEqual(["P1", 'Cerveja "Puro Malte"']);
  });

  it("mantem a quebra de linha dentro de um campo entre aspas", () => {
    // Ler linha a linha partiria o registro no meio: uma linha invalida e outra
    // fantasma, e o relatorio de erro apontando para a linha errada.
    const linhas = lerCsv('sku;descricao\nP1;"Linha um\nLinha dois"\nP2;Simples\n');
    expect(linhas).toHaveLength(3);
    expect(linhas[1]!.campos[1]).toBe("Linha um\nLinha dois");
    expect(linhas[2]!.campos).toEqual(["P2", "Simples"]);
  });

  it("aceita o fim de linha do Windows", () => {
    const linhas = lerCsv("sku;nome\r\nP1;Arroz\r\n");
    expect(linhas).toHaveLength(2);
    expect(linhas[1]!.campos).toEqual(["P1", "Arroz"]);
  });

  it("descarta o BOM do Excel", () => {
    // Sem isso a PRIMEIRA coluna nunca casa com o mapeamento, e o defeito rende
    // horas porque na tela ela aparece com o nome certo.
    const linhas = lerCsv("﻿sku;nome\nP1;Arroz\n");
    expect(linhas[0]!.campos[0]).toBe("sku");
  });

  it("nao inventa uma linha vazia no fim do arquivo", () => {
    expect(lerCsv("sku;nome\nP1;Arroz\n\n")).toHaveLength(2);
    expect(lerCsv("sku;nome\nP1;Arroz")).toHaveLength(2);
  });

  it("preserva campo vazio no meio", () => {
    const linhas = lerCsv("a;b;c\n1;;3\n");
    expect(linhas[1]!.campos).toEqual(["1", "", "3"]);
  });

  it("preserva campo vazio no fim", () => {
    const linhas = lerCsv("a;b;c\n1;2;\n");
    expect(linhas[1]!.campos).toEqual(["1", "2", ""]);
  });
});

describe("descoberta do separador", () => {
  it("reconhece ponto e virgula, virgula, tabulacao e barra", () => {
    expect(descobrirSeparador("a;b;c")).toBe(";");
    expect(descobrirSeparador("a,b,c")).toBe(",");
    expect(descobrirSeparador("a\tb\tc")).toBe("\t");
    expect(descobrirSeparador("a|b|c")).toBe("|");
  });

  it("ignora o separador que esta dentro das aspas", () => {
    // Um nome com virgula nao pode decidir o formato do arquivo inteiro.
    expect(descobrirSeparador('sku;nome\n"P,1";"Arroz, tipo 1"')).toBe(";");
  });

  it("no empate escolhe o ponto e virgula, que e o do Excel brasileiro", () => {
    expect(descobrirSeparador("sku")).toBe(";");
  });
});

describe("normalizacao do cabecalho", () => {
  it("casa a mesma coluna escrita de tres jeitos", () => {
    // Obrigar o cliente a renomear o arquivo dele antes de importar e o tipo de
    // exigencia que faz a importacao ser abandonada no meio.
    expect(normalizarCabecalho("Preço de Venda")).toBe("preco_de_venda");
    expect(normalizarCabecalho("preco de venda")).toBe("preco_de_venda");
    expect(normalizarCabecalho("PREÇO DE VENDA")).toBe("preco_de_venda");
  });

  it("tira separador de sobra das pontas", () => {
    expect(normalizarCabecalho(" Código (SKU) ")).toBe("codigo_sku");
  });
});
