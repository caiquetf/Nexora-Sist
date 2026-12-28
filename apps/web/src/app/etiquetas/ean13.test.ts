import { describe, expect, it } from "vitest";
import { modulosEan13, paraEan13 } from "./ean13";

describe("EAN-13 da etiqueta", () => {
  it("aceita as etiquetas da loja e as de fábrica", () => {
    // As duas primeiras estao nas fotos das etiquetas de hoje.
    expect(paraEan13("1000000032123")).toBe("1000000032123");
    expect(paraEan13("1000000027099")).toBe("1000000027099");
    expect(paraEan13("7891234567895")).toBe("7891234567895");
  });

  it("UPC-A de 12 dígitos vira EAN-13 com zero na frente", () => {
    expect(paraEan13("036000291452")).toBe("0036000291452");
  });

  it("recusa verificador errado, tamanho errado e vazio", () => {
    expect(paraEan13("1000000032124")).toBeNull();
    expect(paraEan13("12345678")).toBeNull();
    expect(paraEan13("")).toBeNull();
    expect(paraEan13(null)).toBeNull();
  });

  it("desenha 95 módulos, com as guardas nas pontas e no meio", () => {
    const m = modulosEan13("1000000032123");
    expect(m).toHaveLength(95);
    expect(m.slice(0, 3)).toBe("101");
    expect(m.slice(45, 50)).toBe("01010");
    expect(m.slice(92)).toBe("101");
  });

  it("confere com a referência da norma (4006381333931)", () => {
    // Exemplo classico do EAN-13; a sequencia abaixo e a da especificacao.
    expect(modulosEan13("4006381333931")).toBe(
      "101" +
        "0001101" +
        "0100111" +
        "0101111" +
        "0111101" +
        "0001001" +
        "0110011" +
        "01010" +
        // Direita: 3 3 3 9 3 1, todos pela tabela R.
        "1000010" +
        "1000010" +
        "1000010" +
        "1110100" +
        "1000010" +
        "1100110" +
        "101",
    );
  });
});
