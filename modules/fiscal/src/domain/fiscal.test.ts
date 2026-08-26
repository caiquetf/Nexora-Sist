import { describe, expect, it } from "vitest";
import {
  ambitoEntreUfs,
  cfopNoAmbito,
  cfopPara,
  cfopValido,
  conferirCfop,
  leituraDoCfop,
} from "./cfop.js";
import {
  CSOSN,
  CST_ICMS,
  codigoNoXml,
  conferirSituacao,
  icmsJaRetidoAntes,
  situacaoPermitida,
  temSubstituicaoTributaria,
  usaCsosn,
} from "./situacao.js";
import { calcularDifal, calcularTributos, type RegraDeTributacao } from "./tributos.js";

describe("CFOP", () => {
  it("le o sentido e o ambito do primeiro digito", () => {
    expect(leituraDoCfop("5102")).toEqual({ sentido: "saida", ambito: "interna" });
    expect(leituraDoCfop("6102")).toEqual({ sentido: "saida", ambito: "interestadual" });
    expect(leituraDoCfop("1202")).toEqual({ sentido: "entrada", ambito: "interna" });
    expect(leituraDoCfop("7102")).toEqual({ sentido: "saida", ambito: "exterior" });
  });

  it("recusa o que nao e CFOP, inclusive os digitos que nao existem", () => {
    // 4 e 8 nao abrem CFOP. Aceita-los deixaria passar um digito trocado.
    for (const invalido of ["4102", "8102", "510", "51022", "abcd", ""]) {
      expect(cfopValido(invalido)).toBe(false);
    }
  });

  it("aponta o codigo certo quando a venda passa a ser para outro estado", () => {
    // O erro que este modulo existe para pegar: 5102 numa venda interestadual
    // e uma nota que a SEFAZ pode AUTORIZAR, e o fisco glosar depois.
    const erro = conferirCfop("5102", { sentido: "saida", ambito: "interestadual" });
    expect(erro).toContain("6102");
    expect(conferirCfop("6102", { sentido: "saida", ambito: "interestadual" })).toBeNull();
  });

  it("aponta o codigo certo quando o sentido esta invertido", () => {
    const erro = conferirCfop("5102", { sentido: "entrada", ambito: "interna" });
    expect(erro).toContain("1102");
  });

  it("preserva a natureza ao trocar de ambito", () => {
    expect(cfopNoAmbito("5405", "interestadual")).toBe("6405");
    expect(cfopPara("6102", { sentido: "entrada", ambito: "interna" })).toBe("1102");
  });

  it("o ambito sai das duas UFs, e exterior nunca e inferido", () => {
    expect(ambitoEntreUfs("SP", "SP")).toBe("interna");
    expect(ambitoEntreUfs("SP", "MG")).toBe("interestadual");
    // UF ausente nao vira exportacao: um cadastro incompleto emitiria como
    // operacao para o exterior, calado.
    expect(ambitoEntreUfs("SP", "")).toBe("interestadual");
  });

  it("ida e volta: todo CFOP valido volta a si mesmo pelo proprio sentido e ambito", () => {
    for (const cfop of ["1102", "2202", "3102", "5102", "6404", "7102"]) {
      expect(cfopPara(cfop, leituraDoCfop(cfop))).toBe(cfop);
    }
  });
});

describe("situacao tributaria", () => {
  it("Simples e MEI usam CSOSN; regime normal usa CST", () => {
    expect(usaCsosn("1")).toBe(true);
    expect(usaCsosn("4")).toBe(true);
    expect(usaCsosn("3")).toBe(false);
  });

  it("o excesso de sublimite (CRT 2) usa CST, e nao CSOSN", () => {
    // O caso que se erra. Quem excedeu o sublimite recolhe o ICMS pelas regras
    // normais, fora da guia unica: destaca ICMS e usa CST. Trata-lo como
    // Simples emitiria sem destaque, e o cliente perderia o credito - a
    // diferenca so apareceria na apuracao DELE.
    expect(usaCsosn("2")).toBe(false);
    expect(situacaoPermitida("2", "00")).toBe(true);
    expect(situacaoPermitida("2", "102")).toBe(false);
  });

  it("recusa o codigo da tabela errada dizendo qual e a tabela certa", () => {
    expect(conferirSituacao("1", "00")).toContain("CSOSN");
    expect(conferirSituacao("3", "102")).toContain("CST");
    expect(conferirSituacao("3", "99")).toContain("nao e um CST");
    expect(conferirSituacao("1", "102")).toBeNull();
  });

  it("as duas tabelas nao se sobrepoem", () => {
    // Se um codigo estivesse nas duas, `conferirSituacao` aprovaria a
    // combinacao errada para um dos regimes.
    const cst = new Set<string>(CST_ICMS);
    expect(CSOSN.filter((c) => cst.has(c))).toEqual([]);
  });

  it("separa reter ST de ST ja retido antes", () => {
    // Confundir os dois faz a revenda reter ST sobre o que ja foi retido: o
    // cliente paga duas vezes o mesmo imposto.
    expect(temSubstituicaoTributaria("10")).toBe(true);
    expect(temSubstituicaoTributaria("60")).toBe(false);
    expect(icmsJaRetidoAntes("60")).toBe(true);
    expect(icmsJaRetidoAntes("500")).toBe(true);
    expect(icmsJaRetidoAntes("10")).toBe(false);
  });

  it("o codigo do XML e origem seguida da situacao", () => {
    expect(codigoNoXml("0", "00")).toBe("000");
    expect(codigoNoXml("1", "102")).toBe("1102");
  });
});

const REGRA_ZERADA: RegraDeTributacao = {
  situacaoIcms: "00",
  origem: "0",
  aliquotaIcms: "0",
  reducaoBaseIcms: "0",
  aliquotaFcp: "0",
  aliquotaIcmsSt: "0",
  mva: "0",
  reducaoBaseIcmsSt: "0",
  aliquotaIpi: "0",
  aliquotaPis: "0",
  aliquotaCofins: "0",
  ipiNaBaseDoIcms: false,
};

const ITEM_SIMPLES = {
  valorProdutos: "1000.00",
  desconto: "0",
  frete: "0",
  seguro: "0",
  outrasDespesas: "0",
};

describe("calculo dos tributos", () => {
  it("ICMS de 18% sobre mil e cento e oitenta", () => {
    const t = calcularTributos(ITEM_SIMPLES, { ...REGRA_ZERADA, aliquotaIcms: "0.18" });
    expect(t.baseIcms).toBe("1000.00");
    expect(t.valorIcms).toBe("180.00");
  });

  it("frete, seguro e despesa entram na base; desconto sai dela", () => {
    const t = calcularTributos(
      {
        valorProdutos: "1000.00",
        desconto: "100.00",
        frete: "50.00",
        seguro: "20.00",
        outrasDespesas: "30.00",
      },
      { ...REGRA_ZERADA, aliquotaIcms: "0.18" },
    );
    expect(t.baseIcms).toBe("1000.00");
    expect(t.valorIcms).toBe("180.00");
  });

  it("reducao de base reduz a base, e nao a aliquota", () => {
    // Sao coisas diferentes no XML: a nota declara base reduzida com aliquota
    // cheia. Reduzir a aliquota daria o mesmo imposto e uma nota errada.
    const t = calcularTributos(ITEM_SIMPLES, {
      ...REGRA_ZERADA,
      aliquotaIcms: "0.18",
      reducaoBaseIcms: "0.3",
    });
    expect(t.baseIcms).toBe("700.00");
    expect(t.valorIcms).toBe("126.00");
  });

  it("o imposto sai da base ARREDONDADA, e nao da base cheia", () => {
    // A SEFAZ reconfere o imposto a partir da base que a nota DECLAROU, e nao
    // do que o emissor tinha internamente. Os numeros abaixo sao escolhidos
    // para que os dois caminhos DIVERGAM - com numeros que batem nos dois, o
    // teste passaria sem testar a ordem, que e o defeito 6 do CLAUDE.md.
    //
    //   base cheia:     10.026 x 18% = 1.80468  -> 1.80
    //   base declarada: 10.03  x 18% = 1.8054   -> 1.81   <- e este o certo
    //
    // Uma base com tres casas nao e artificio: 3 unidades a 3,342 da 10,026.
    const t = calcularTributos(
      { ...ITEM_SIMPLES, valorProdutos: "10.026" },
      { ...REGRA_ZERADA, aliquotaIcms: "0.18" },
    );
    expect(t.baseIcms).toBe("10.03");
    expect(t.valorIcms).toBe("1.81");
  });

  it("no Simples o ICMS nao e destacado", () => {
    const t = calcularTributos(ITEM_SIMPLES, {
      ...REGRA_ZERADA,
      situacaoIcms: "102",
      aliquotaIcms: "0.18",
    });
    expect(t.baseIcms).toBe("0.00");
    expect(t.valorIcms).toBe("0.00");
  });

  it.each(["40", "41", "50", "51", "60"])("o CST %s nao destaca ICMS", (cst) => {
    const t = calcularTributos(ITEM_SIMPLES, {
      ...REGRA_ZERADA,
      situacaoIcms: cst,
      aliquotaIcms: "0.18",
    });
    expect(t.valorIcms).toBe("0.00");
  });

  it("o IPI entra na base do ICMS so quando a operacao manda", () => {
    const semIpiNaBase = calcularTributos(ITEM_SIMPLES, {
      ...REGRA_ZERADA,
      aliquotaIcms: "0.18",
      aliquotaIpi: "0.10",
    });
    expect(semIpiNaBase.valorIpi).toBe("100.00");
    expect(semIpiNaBase.baseIcms).toBe("1000.00");

    const comIpiNaBase = calcularTributos(ITEM_SIMPLES, {
      ...REGRA_ZERADA,
      aliquotaIcms: "0.18",
      aliquotaIpi: "0.10",
      ipiNaBaseDoIcms: true,
    });
    expect(comIpiNaBase.baseIcms).toBe("1100.00");
    expect(comIpiNaBase.valorIcms).toBe("198.00");
  });

  it("PIS e COFINS nao levam o IPI na base", () => {
    const t = calcularTributos(ITEM_SIMPLES, {
      ...REGRA_ZERADA,
      aliquotaIpi: "0.10",
      aliquotaPis: "0.0165",
      aliquotaCofins: "0.076",
      ipiNaBaseDoIcms: true,
    });
    expect(t.basePis).toBe("1000.00");
    expect(t.valorPis).toBe("16.50");
    expect(t.valorCofins).toBe("76.00");
  });

  it("o FCP acompanha a base do ICMS", () => {
    const t = calcularTributos(ITEM_SIMPLES, {
      ...REGRA_ZERADA,
      aliquotaIcms: "0.18",
      reducaoBaseIcms: "0.3",
      aliquotaFcp: "0.02",
    });
    expect(t.baseFcp).toBe("700.00");
    expect(t.valorFcp).toBe("14.00");
  });
});

describe("substituicao tributaria", () => {
  const COM_ST: RegraDeTributacao = {
    ...REGRA_ZERADA,
    situacaoIcms: "10",
    aliquotaIcms: "0.12",
    aliquotaIcmsSt: "0.18",
    mva: "0.40",
  };

  it("agrega pela MVA, aplica a interna do DESTINO e abate o ICMS proprio", () => {
    const t = calcularTributos(ITEM_SIMPLES, COM_ST);
    // base ST = 1000 * 1,40 = 1400; 1400 * 18% = 252; menos 120 de proprio.
    expect(t.baseIcmsSt).toBe("1400.00");
    expect(t.valorIcmsSt).toBe("132.00");
    expect(t.valorIcms).toBe("120.00");
  });

  it("o IPI entra na base do ST mesmo quando nao entra na do ICMS", () => {
    const t = calcularTributos(ITEM_SIMPLES, { ...COM_ST, aliquotaIpi: "0.10" });
    expect(t.baseIcms).toBe("1000.00");
    // (1000 + 100) * 1,40 = 1540
    expect(t.baseIcmsSt).toBe("1540.00");
  });

  it("no Simples o ICMS proprio NAO e destacado, mas E abatido do ST", () => {
    // Zerar o proprio junto com o destaque inflaria o ST em exatamente o valor
    // do ICMS, e o numero sai plausivel - ninguem percebe olhando a nota.
    const t = calcularTributos(ITEM_SIMPLES, { ...COM_ST, situacaoIcms: "202" });
    expect(t.valorIcms).toBe("0.00");
    expect(t.valorIcmsSt).toBe("132.00");
  });

  it("ST nunca e negativo", () => {
    // Interna do destino menor que a daqui, com MVA baixa: a conta da
    // negativo. ST negativo seria o Estado devolvendo imposto na nota, e
    // apareceria como credito no cliente.
    const t = calcularTributos(ITEM_SIMPLES, {
      ...COM_ST,
      aliquotaIcms: "0.18",
      aliquotaIcmsSt: "0.07",
      mva: "0",
    });
    expect(t.valorIcmsSt).toBe("0.00");
  });

  it("situacao sem ST nao apura ST, mesmo com MVA e aliquota preenchidas", () => {
    // A regra pode vir do cadastro com MVA preenchida; quem decide e a
    // situacao. Apurar ST aqui cobraria imposto de quem nao deve.
    const t = calcularTributos(ITEM_SIMPLES, { ...COM_ST, situacaoIcms: "00" });
    expect(t.valorIcmsSt).toBe("0.00");
    expect(t.baseIcmsSt).toBe("0.00");
  });

  it("ICMS ja retido antes nao retem de novo", () => {
    const t = calcularTributos(ITEM_SIMPLES, { ...COM_ST, situacaoIcms: "60" });
    expect(t.valorIcmsSt).toBe("0.00");
  });
});

describe("DIFAL", () => {
  it("a diferenca vai 100% para o destino", () => {
    // Desde 2019 nao ha mais partilha com a origem. Guardar o resquicio dela
    // seria escrever hoje um defeito para daqui a uma refatoracao.
    const d = calcularDifal({
      base: "1000.00",
      aliquotaInterestadual: "0.12",
      aliquotaInternaDestino: "0.18",
      aliquotaFcpDestino: "0.02",
    });
    expect(d.valorDifal).toBe("60.00");
    expect(d.valorFcpDestino).toBe("20.00");
  });

  it("nao existe DIFAL negativo", () => {
    const d = calcularDifal({
      base: "1000.00",
      aliquotaInterestadual: "0.12",
      aliquotaInternaDestino: "0.07",
      aliquotaFcpDestino: "0",
    });
    expect(d.valorDifal).toBe("0.00");
  });
});

describe("a metade adversaria", () => {
  // Um teste de invariante sem a metade que TENTA gravar o estado proibido nao
  // testa nada (CLAUDE.md, defeito 6). Aqui a invariante e: nenhum tributo
  // calculado sai negativo, e nenhum sai de uma situacao que nao o comporta.

  it("nenhum tributo sai negativo, em nenhuma combinacao de aliquota e situacao", () => {
    const situacoes = [...CST_ICMS, ...CSOSN];
    const aliquotas = ["0", "0.04", "0.07", "0.12", "0.18", "0.25"];
    const mvas = ["0", "0.4", "1.2"];

    for (const situacaoIcms of situacoes) {
      for (const aliquotaIcms of aliquotas) {
        for (const aliquotaIcmsSt of aliquotas) {
          for (const mva of mvas) {
            const t = calcularTributos(
              { ...ITEM_SIMPLES, desconto: "137.77", frete: "13.13" },
              {
                ...REGRA_ZERADA,
                situacaoIcms,
                aliquotaIcms,
                aliquotaIcmsSt,
                mva,
                reducaoBaseIcms: "0.2833",
                aliquotaIpi: "0.065",
                aliquotaPis: "0.0165",
                aliquotaCofins: "0.076",
              },
            );
            for (const [campo, valor] of Object.entries(t)) {
              expect(`${campo}=${valor}`).not.toMatch(/=-/);
            }
          }
        }
      }
    }
  });

  it("toda situacao sem destaque tem ICMS zero, por todos os caminhos", () => {
    // Inclusive os que a aplicacao nao usa: com IPI na base, com reducao, com
    // frete e com ST junto.
    for (const situacaoIcms of ["40", "41", "50", "51", "60", ...CSOSN]) {
      const t = calcularTributos(
        {
          valorProdutos: "999.99",
          desconto: "1.11",
          frete: "7.77",
          seguro: "3.33",
          outrasDespesas: "5.55",
        },
        {
          ...REGRA_ZERADA,
          situacaoIcms,
          aliquotaIcms: "0.18",
          reducaoBaseIcms: "0.1",
          aliquotaIpi: "0.05",
          ipiNaBaseDoIcms: true,
          aliquotaIcmsSt: "0.18",
          mva: "0.4",
        },
      );
      expect({ situacaoIcms, base: t.baseIcms, valor: t.valorIcms }).toEqual({
        situacaoIcms,
        base: "0.00",
        valor: "0.00",
      });
    }
  });
});
