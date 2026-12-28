import { describe, expect, it } from "vitest";
import { limiteSuperior, normalizarParaBusca, palavrasDaBusca, textoDeBusca } from "./busca.js";
import { ehCodigoInterno, normalizarGtin, validarGtin } from "./gtin.js";
import { daUnidadeBase, paraUnidadeBase, quantidadeCabeNaUnidade } from "./unidade.js";

describe("normalizacao de busca", () => {
  it("tira o acento, porque ninguem digita acento na busca", () => {
    // O problema que so tem no Brasil e aparece no primeiro dia: quem procura
    // acucar escreve "acucar", e o produto esta cadastrado como "Açúcar".
    expect(normalizarParaBusca("Açúcar Cristal")).toBe("acucar cristal");
    expect(normalizarParaBusca("Pão de Ló")).toBe("pao de lo");
    expect(normalizarParaBusca("Manteiga Extra")).toBe("manteiga extra");
  });

  it("pontuacao vira espaco, e nao nada", () => {
    // "PROD-1234" precisa ser encontrado tanto por "prod" quanto por "1234".
    // Apagando a pontuacao viraria "prod1234", e nenhuma das duas acharia.
    expect(normalizarParaBusca("PROD-1234")).toBe("prod 1234");
    expect(normalizarParaBusca("Refri 2L (lata)")).toBe("refri 2l lata");
  });

  it("junta nome, codigo e codigo de barras num texto so", () => {
    // Quem esta no balcao com o produto na mao procura pelo codigo de barras.
    expect(textoDeBusca(["Açúcar", "SKU-9", "7891234567895"])).toBe("acucar sku 9 7891234567895");
    expect(textoDeBusca(["Café", null, undefined])).toBe("cafe");
  });

  it("cada palavra e procurada, e todas precisam casar", () => {
    // Quem digita "acucar cristal" quer o que tem as DUAS palavras, em qualquer
    // ordem. Frase exata nao acharia "Cristal Acucar Refinado"; qualquer uma
    // das palavras traria a loja inteira.
    expect(palavrasDaBusca("açúcar cristal")).toEqual(["acucar", "cristal"]);
    expect(palavrasDaBusca("  Café  ")).toEqual(["cafe"]);
  });

  it("termo sem nada digitavel nao procura palavra nenhuma", () => {
    // Quem chama entao nao aplica filtro, em vez de montar uma consulta que nao
    // filtra coisa alguma.
    expect(palavrasDaBusca("   ")).toEqual([]);
    expect(palavrasDaBusca("!!!")).toEqual([]);
  });

  it("o limite do prefixo vem depois de qualquer termo que comece com ele", () => {
    // A busca por prefixo e um INTERVALO porque `>=` e `<` sao os unicos
    // operadores de texto que o PostgreSQL aceita aplicar ANTES da clausula de
    // RLS. `LIKE` seria mais legivel e nao serve.
    const teto = limiteSuperior("acuc");
    expect("acucar" < teto).toBe(true);
    expect("acuc" < teto).toBe(true);
    expect("acucarzzz" < teto).toBe(true);
    expect("acud" < teto).toBe(false);
  });
});

describe("codigo de barras", () => {
  it("aceita GTIN-13 valido", () => {
    expect(validarGtin("7891234567895")).toBe(true);
    expect(validarGtin("789 1234 567895")).toBe(true);
  });

  it("aceita GTIN-8, GTIN-12 e GTIN-14", () => {
    // Todos usam o mesmo verificador. Uma implementacao que alternasse os pesos
    // a partir da ESQUERDA acertaria o de 13 e erraria o de 12 e o de 14,
    // porque o comprimento e par num caso e impar no outro.
    expect(validarGtin("96385074")).toBe(true);
    expect(validarGtin("012345678905")).toBe(true);
    expect(validarGtin("00012345678905")).toBe(true);
  });

  it("recusa digito verificador trocado", () => {
    // O ponto de conferir: o codigo errado nao aparece no cadastro, aparece
    // meses depois no balcao, quando o leitor bipa e nao acha nada.
    expect(validarGtin("7891234567896")).toBe(false);
    expect(validarGtin("7891234567885")).toBe(false);
  });

  it("recusa tamanho fora do padrao", () => {
    expect(validarGtin("789123456789")).toBe(false);
    expect(validarGtin("12345")).toBe(false);
    expect(validarGtin("")).toBe(false);
  });

  it("recusa codigo todo de zeros", () => {
    expect(validarGtin("0000000000000")).toBe(false);
  });

  it("reconhece o codigo interno da balanca", () => {
    // Prefixo 2 e reservado para uso interno: e o que a balanca do hortifruti
    // imprime. NAO e um GTIN registrado, e nao pode ir para a nota como se
    // fosse - quem valida precisa saber a diferenca para avisar, nao recusar.
    expect(ehCodigoInterno("2123456789004")).toBe(true);
    expect(ehCodigoInterno("7891234567895")).toBe(false);
  });

  it("normaliza tirando o que o leitor nao manda", () => {
    expect(normalizarGtin("789-1234.567895")).toBe("7891234567895");
  });
});

describe("unidade e conversao", () => {
  it("recusa fracao numa unidade que nao aceita", () => {
    // Peca vendida em "UN" nao tem meia peca. Sem esta regra, 0,5 peca entra
    // numa importacao e a contagem nunca mais fecha.
    expect(quantidadeCabeNaUnidade("3", 0)).toBe(true);
    expect(quantidadeCabeNaUnidade("3.5", 0)).toBe(false);
    expect(quantidadeCabeNaUnidade("2.500", 3)).toBe(true);
    expect(quantidadeCabeNaUnidade("2.5001", 3)).toBe(false);
  });

  it("zeros a direita nao contam como casa usada", () => {
    // "2.500" em KG com 3 casas e o mesmo que "2,5", e recusar seria recusar o
    // que a propria balanca imprime.
    expect(quantidadeCabeNaUnidade("2.500", 1)).toBe(true);
  });

  it("converte para a unidade base sem ponto flutuante", () => {
    // `0.1 * 3` em `number` da 0.30000000000000004. Num ERP essa diferenca vira
    // estoque que nao fecha por um milesimo, e alguem passa um dia procurando.
    expect(paraUnidadeBase("2", "12")).toBe("24");
    expect(paraUnidadeBase("0.1", "3")).toBe("0.3");
    expect(paraUnidadeBase("1.5", "24")).toBe("36");
    expect(paraUnidadeBase("3", "0.001")).toBe("0.003");
  });

  it("converte de volta, arredondando em vez de truncar", () => {
    // Truncar sempre para baixo perderia um milesimo por linha; mil linhas
    // depois o estoque nao fecha.
    expect(daUnidadeBase("24", "12")).toBe("2");
    expect(daUnidadeBase("25", "12", 4)).toBe("2.0833");
    expect(daUnidadeBase("1", "3", 6)).toBe("0.333333");
  });

  it("nao erra por um fator de dez quando a quantidade tem mais casas que o resultado", () => {
    // 0.12345678 dividido por 2 e 0.06172839. Com seis casas: 0.061728.
    // O calculo escalava o numerador e descartava o expoente NEGATIVO - o que
    // acontece justamente quando a quantidade tem mais casas do que o resultado
    // pede -, e devolvia dez vezes o valor. Uma quantidade dez vezes maior no
    // estoque nao e um arredondamento: e uma contagem que ninguem consegue
    // explicar.
    expect(daUnidadeBase("0.12345678", "2", 6)).toBe("0.061728");
    expect(daUnidadeBase("0.123456789", "3", 2)).toBe("0.04");
    expect(daUnidadeBase("1.5", "3", 1)).toBe("0.5");
    // E o caminho de ida e volta continua fechando.
    expect(daUnidadeBase(paraUnidadeBase("2.5", "12"), "12", 3)).toBe("2.5");
  });

  it("recusa fator zero em vez de dividir por zero", () => {
    expect(() => daUnidadeBase("10", "0")).toThrow(/zero/);
  });
});

describe("código de barras da loja", () => {
  it("segue o padrão do Venda Plus: 1 + número em 11 dígitos + verificador", async () => {
    const { codigoDeBarrasDaLoja } = await import("./gtin.js");
    // Os dois sao etiquetas reais da loja, exportadas do Venda Plus.
    expect(codigoDeBarrasDaLoja(2515)).toBe("1000000025156");
    expect(codigoDeBarrasDaLoja(826)).toBe("1000000008265");
    expect(codigoDeBarrasDaLoja(4163)).toBe("1000000041637");
  });

  it("o código gerado passa na conferência de GTIN do próprio cadastro", async () => {
    const { codigoDeBarrasDaLoja, validarGtin } = await import("./gtin.js");
    for (const n of [1, 9, 10, 99, 12345, 99_999_999_999]) {
      expect(validarGtin(codigoDeBarrasDaLoja(n))).toBe(true);
    }
  });

  it("recusa número que não cabe: NaN, zero, negativo, fração, grande demais", async () => {
    const { codigoDeBarrasDaLoja } = await import("./gtin.js");
    for (const n of [Number.NaN, 0, -1, 1.5, 100_000_000_000]) {
      expect(() => codigoDeBarrasDaLoja(n)).toThrow(RangeError);
    }
  });

  it("lê o número de volta só de um código da loja válido", async () => {
    const { numeroDoCodigoDaLoja } = await import("./gtin.js");
    expect(numeroDoCodigoDaLoja("1000000025156")).toBe(2515);
    expect(numeroDoCodigoDaLoja("1000000025157")).toBeNull(); // verificador errado
    expect(numeroDoCodigoDaLoja("7891234567895")).toBeNull(); // EAN de fabrica
    expect(numeroDoCodigoDaLoja("100000002515")).toBeNull(); // curto
  });
});
