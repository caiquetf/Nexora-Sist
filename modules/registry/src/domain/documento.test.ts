import { describe, expect, it } from "vitest";
import {
  formatarDocumento,
  normalizarDocumento,
  validarCnpj,
  validarCpf,
  validarDocumento,
} from "./documento.js";

describe("CPF", () => {
  it("aceita um CPF valido, com e sem mascara", () => {
    expect(validarCpf("111.444.777-35")).toBe(true);
    expect(validarCpf("11144477735")).toBe(true);
  });

  it("recusa um digito verificador trocado", () => {
    // O ponto do modulo 11 e este: trocar UM digito tem de reprovar. Um
    // "validador" que so confere o tamanho aceitaria os dois.
    expect(validarCpf("11144477736")).toBe(false);
    expect(validarCpf("11144477725")).toBe(false);
  });

  it("recusa dois digitos trocados de posicao", () => {
    // Erro de digitacao mais comum que existe, e o que uma soma simples nao
    // pega: os pesos por posicao sao o que faz a transposicao reprovar.
    expect(validarCpf("11414477735")).toBe(false);
  });

  it("recusa todos os digitos iguais", () => {
    // Passam no modulo 11 e nao existem. Sao tambem o que alguem digita para
    // "so preencher o campo", e um cadastro cheio deles impede deduplicar
    // por documento depois.
    for (const d of "0123456789") expect(validarCpf(d.repeat(11))).toBe(false);
  });

  it("recusa tamanho errado e letra", () => {
    expect(validarCpf("1114447773")).toBe(false);
    expect(validarCpf("111444777355")).toBe(false);
    expect(validarCpf("1114447773A")).toBe(false);
  });

  it("aceita CPF cujo verificador e zero", () => {
    // Resto 0 ou 1 vira digito 0. Uma implementacao que fizesse `11 - resto`
    // sempre produziria 10 ou 11 aqui, que nao cabem numa posicao.
    expect(validarCpf("00000000191")).toBe(true);
  });
});

describe("CNPJ", () => {
  it("aceita um CNPJ numerico valido, com e sem mascara", () => {
    expect(validarCnpj("11.222.333/0001-81")).toBe(true);
    expect(validarCnpj("11222333000181")).toBe(true);
  });

  it("aceita o CNPJ ALFANUMERICO do exemplo oficial", () => {
    // `12.ABC.345/01DE-35` e o exemplo publicado pela Receita para o formato
    // que vale a partir de julho de 2026 (IN RFB 2.229/2024). Os verificadores
    // sao os mesmos digitos que o calculo tem de produzir - e por isso este
    // caso vale mais que qualquer numero que este teste inventasse: ele veio
    // de fora, com a resposta ja dada.
    expect(validarCnpj("12.ABC.345/01DE-35")).toBe(true);
    expect(validarCnpj("12ABC34501DE35")).toBe(true);
  });

  it("recusa o alfanumerico com um verificador trocado", () => {
    expect(validarCnpj("12ABC34501DE34")).toBe(false);
    expect(validarCnpj("12ABC34501DE45")).toBe(false);
  });

  it("recusa letra nos dois verificadores", () => {
    // As doze primeiras posicoes viraram alfanumericas; os verificadores NAO.
    expect(validarCnpj("12ABC34501DEA5")).toBe(false);
    expect(validarCnpj("12ABC34501DE3A")).toBe(false);
  });

  it("recusa minusculas que nao formam um documento valido", () => {
    // A normalizacao sobe para maiuscula: `12abc34501de35` e o mesmo documento.
    expect(validarCnpj("12abc34501de35")).toBe(true);
  });

  it("recusa tamanho errado e todos iguais", () => {
    expect(validarCnpj("1122233300018")).toBe(false);
    expect(validarCnpj("112223330001811")).toBe(false);
    expect(validarCnpj("00000000000000")).toBe(false);
  });
});

describe("o documento que o tipo de pessoa exige", () => {
  it("pessoa fisica pede CPF e pessoa juridica pede CNPJ", () => {
    // Trocar os dois e o engano de cadastro mais comum, e passa despercebido
    // porque os dois "parecem numero de documento".
    expect(validarDocumento("individual", "111.444.777-35")).toBe(true);
    expect(validarDocumento("individual", "11.222.333/0001-81")).toBe(false);
    expect(validarDocumento("company", "11.222.333/0001-81")).toBe(true);
    expect(validarDocumento("company", "111.444.777-35")).toBe(false);
  });
});

describe("normalizacao e formatacao", () => {
  it("guarda sem pontuacao e exibe com", () => {
    // O armazenamento sem mascara e o que faz o indice unico funcionar quando
    // um veio digitado com ponto e outro sem - e o que permite procurar por
    // um pedaco do numero.
    expect(normalizarDocumento("11.222.333/0001-81")).toBe("11222333000181");
    expect(normalizarDocumento(" 12.abc.345/01de-35 ")).toBe("12ABC34501DE35");
    expect(formatarDocumento("11222333000181")).toBe("11.222.333/0001-81");
    expect(formatarDocumento("12ABC34501DE35")).toBe("12.ABC.345/01DE-35");
    expect(formatarDocumento("11144477735")).toBe("111.444.777-35");
  });

  it("devolve o que nao reconhece sem inventar mascara", () => {
    expect(formatarDocumento("123")).toBe("123");
  });
});
