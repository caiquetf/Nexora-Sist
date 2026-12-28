import { describe, expect, it } from "vitest";
import { NfeInvalida, arredondarDecimal, lerNfe } from "./nfe";

/** Uma NF-e como a que o fornecedor manda, com o essencial de cada grupo. */
export const NFE_EXEMPLO = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe35261228877451000120550010000045211000045210" versao="4.00">
      <ide><serie>1</serie><nNF>4521</nNF><dhEmi>2026-12-22T10:31:00-03:00</dhEmi></ide>
      <emit><CNPJ>11222333000181</CNPJ><xNome>ERVAS PEDRO COMERCIO LTDA</xNome><xFant>ERVAS PEDRO</xFant></emit>
      <det nItem="1">
        <prod>
          <cProd>ALE-01</cProd><cEAN>7891234567895</cEAN><xProd>ERVA ALECRIM 30G</xProd>
          <NCM>12119090</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10.0000</qCom>
          <vUnCom>3.0000000000</vUnCom><vProd>30.00</vProd><cEANTrib>7891234567895</cEANTrib>
        </prod>
      </det>
      <det nItem="2">
        <prod>
          <cProd>VEL-7</cProd><cEAN>SEM GTIN</cEAN><xProd>VELA 7 DIAS BRANCA</xProd>
          <NCM>34060000</NCM><uCom>UN</uCom><qCom>2.0000</qCom>
          <vUnCom>12.3456789</vUnCom><vProd>24.69</vProd><vDesc>1.00</vDesc><cEANTrib>SEM GTIN</cEANTrib>
        </prod>
      </det>
      <total><ICMSTot>
        <vProd>54.69</vProd><vFrete>5.00</vFrete><vSeg>0.00</vSeg><vDesc>1.00</vDesc>
        <vII>0.00</vII><vIPI>2.50</vIPI><vST>1.10</vST><vOutro>0.40</vOutro><vNF>62.69</vNF>
      </ICMSTot></total>
    </infNFe>
  </NFe>
  <protNFe><infProt><chNFe>35261228877451000120550010000045211000045210</chNFe></infProt></protNFe>
</nfeProc>`;

describe("ler a NF-e do fornecedor", () => {
  it("cabeçalho, emitente e totais", () => {
    const n = lerNfe(NFE_EXEMPLO);
    expect(n.chave).toBe("35261228877451000120550010000045211000045210");
    expect(n.numero).toBe("4521");
    expect(n.serie).toBe("1");
    expect(n.emissao).toBe("2026-12-22");
    expect(n.emitente).toEqual({ documento: "11222333000181", nome: "ERVAS PEDRO" });
    expect(n.frete).toBe("5");
    expect(n.desconto).toBe("1");
    // IPI + ST + outras: custo para quem esta no Simples.
    expect(n.outras).toBe("4");
    expect(n.total).toBe("62.69");
  });

  it("itens com código do fornecedor, código de barras e preço em seis casas", () => {
    const [a, b] = lerNfe(NFE_EXEMPLO).itens;
    expect(a).toEqual({
      codigo: "ALE-01",
      ean: "7891234567895",
      descricao: "ERVA ALECRIM 30G",
      unidade: "UN",
      ncm: "12119090",
      quantidade: "10",
      precoUnitario: "3",
      desconto: "0",
    });
    // "SEM GTIN" nao e codigo de barras.
    expect(b!.ean).toBeNull();
    expect(b!.precoUnitario).toBe("12.345679");
    expect(b!.desconto).toBe("1");
  });

  it("o total da nota fecha com o que a tela vai somar", () => {
    const n = lerNfe(NFE_EXEMPLO);
    const produtos = n.itens.reduce(
      (s, i) => s + Number(i.quantidade) * Number(i.precoUnitario),
      0,
    );
    const total =
      produtos - Number(n.desconto) + Number(n.frete) + Number(n.seguro) + Number(n.outras);
    expect(total).toBeCloseTo(Number(n.total), 1);
  });

  it("sem o protocolo, a chave sai do Id do infNFe", () => {
    const sem = NFE_EXEMPLO.replace(/<protNFe>[\s\S]*<\/protNFe>/, "");
    expect(lerNfe(sem).chave).toBe("35261228877451000120550010000045211000045210");
  });

  it("recusa o que não é NF-e, com uma frase que diz o que conferir", () => {
    expect(() => lerNfe("isto nao e xml")).toThrow(NfeInvalida);
    expect(() => lerNfe("<pedido><numero>1</numero></pedido>")).toThrow(/não é uma NF-e/);
    expect(() => lerNfe(NFE_EXEMPLO.replace(/<det nItem[\s\S]*<\/det>/, ""))).toThrow(
      /não tem itens/,
    );
  });

  it("arredonda em texto, metade para cima", () => {
    expect(arredondarDecimal("12.3456785")).toBe("12.345679");
    expect(arredondarDecimal("12.3456784")).toBe("12.345678");
    expect(arredondarDecimal("0.9999999")).toBe("1");
    expect(arredondarDecimal("3.0000000000")).toBe("3");
    expect(arredondarDecimal("7")).toBe("7");
    expect(() => arredondarDecimal("1,50")).toThrow(NfeInvalida);
  });
});
