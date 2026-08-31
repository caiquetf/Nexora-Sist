import { describe, expect, it } from "vitest";
import {
  ESTADOS_DO_DOCUMENTO,
  ESTADO_DEPOIS_DO_EVENTO,
  TIPOS_DE_EVENTO,
  aceitaEdicao,
  consumiuNumero,
  dentroDoPrazoDeCancelamento,
  destinosDe,
  ehTerminal,
  ehValida,
  motivoDeNaoPoder,
  transicaoPermitida,
  type EstadoDoDocumento,
} from "./documento.js";
import {
  CODIGO_DA_UF,
  chaveValida,
  digitoVerificador,
  lerChave,
  montarChave,
  novoCodigoNumerico,
} from "./chave.js";

describe("o ciclo de vida do documento fiscal", () => {
  it("o rascunho e o unico estado sem numero", () => {
    expect(consumiuNumero("rascunho")).toBe(false);
    for (const estado of ESTADOS_DO_DOCUMENTO.filter((e) => e !== "rascunho")) {
      expect({ estado, consumiu: consumiuNumero(estado) }).toEqual({ estado, consumiu: true });
    }
  });

  it("o rejeitado volta para pendente - com o mesmo numero", () => {
    // O caminho legal do documento recusado e corrigir e retransmitir, e nao
    // emitir outro: emitir outro deixaria o numero anterior sem destino, e a
    // sequencia com uma lacuna que ninguem consegue explicar depois.
    expect(transicaoPermitida("rejeitado", "pendente")).toBe(true);
    expect(aceitaEdicao("rejeitado")).toBe(true);
  });

  it("so o rascunho e o rejeitado aceitam edicao", () => {
    // Mexer nos itens de um documento ja numerado mudaria o conteudo de um
    // numero que a SEFAZ pode ja ter visto.
    const editaveis = ESTADOS_DO_DOCUMENTO.filter(aceitaEdicao);
    expect(editaveis).toEqual(["rascunho", "rejeitado"]);
  });

  it("os quatro terminais nao tem saida", () => {
    const terminais = ESTADOS_DO_DOCUMENTO.filter(ehTerminal);
    expect(terminais).toEqual(["denegado", "cancelado", "inutilizado"]);
  });

  it("so a autorizada e valida perante terceiros", () => {
    const validas = ESTADOS_DO_DOCUMENTO.filter(ehValida);
    expect(validas).toEqual(["autorizado"]);
  });

  it("denegada nao se cancela nem se inutiliza, e a frase diz o porque", () => {
    // O caso que mais gera tentativa errada: parece cancelavel e nao e. A nota
    // nunca foi autorizada, entao nao ha o que cancelar - e para a SEFAZ o
    // numero JA consta como usado, entao tambem nao se inutiliza.
    expect(transicaoPermitida("denegado", "cancelado")).toBe(false);
    expect(transicaoPermitida("denegado", "inutilizado")).toBe(false);
    const frase = motivoDeNaoPoder("denegado", "cancelado");
    expect(frase).toContain("nunca foi autorizada");
    expect(frase).toContain("Emita outra");
  });

  it("do transmitido nao se adivinha: consulta-se", () => {
    // Retransmitir as cegas duplicaria o envio de um documento cujo destino
    // ninguem sabe ainda. A volta para `pendente` existe, mas so pela consulta -
    // ver `estadoDepoisDaConsulta`.
    expect(motivoDeNaoPoder("transmitido", "cancelado")).toContain("Consulte a situação");
    expect(motivoDeNaoPoder("transmitido", "inutilizado")).toContain("Consulte a situação");
  });

  it("so a autorizada e cancelavel", () => {
    for (const estado of ESTADOS_DO_DOCUMENTO.filter((e) => e !== "autorizado")) {
      expect({ estado, pode: transicaoPermitida(estado, "cancelado") }).toEqual({
        estado,
        pode: false,
      });
    }
    expect(transicaoPermitida("autorizado", "cancelado")).toBe(true);
  });

  it("so um numero que nunca virou nota se inutiliza", () => {
    const inutilizaveis = ESTADOS_DO_DOCUMENTO.filter((e) => transicaoPermitida(e, "inutilizado"));
    expect(inutilizaveis).toEqual(["pendente", "rejeitado"]);
  });

  it("nao ha estado inalcancavel, e o rascunho e a unica porta de entrada", () => {
    // Um estado que nada alcanca e um estado que nunca acontece: ou falta uma
    // transicao, ou o estado sobra. As duas leituras precisam de conserto.
    const alcancados = new Set<EstadoDoDocumento>();
    for (const estado of ESTADOS_DO_DOCUMENTO) {
      for (const destino of destinosDe(estado)) alcancados.add(destino);
    }
    const orfaos = ESTADOS_DO_DOCUMENTO.filter((e) => e !== "rascunho" && !alcancados.has(e));
    expect(orfaos).toEqual([]);
    expect(alcancados.has("rascunho")).toBe(false);
  });

  it("todo evento sabe em que estado deixa o documento", () => {
    for (const tipo of TIPOS_DE_EVENTO) {
      expect(Object.hasOwn(ESTADO_DEPOIS_DO_EVENTO, tipo)).toBe(true);
    }
    // A carta de correcao e a excecao: a nota segue autorizada. Trata-la como
    // transicao apagaria a autorizacao original da linha do tempo.
    expect(ESTADO_DEPOIS_DO_EVENTO.carta_de_correcao).toBeNull();
    expect(ESTADO_DEPOIS_DO_EVENTO.cancelamento).toBe("cancelado");
  });
});

describe("o prazo de cancelamento", () => {
  const autorizada = new Date("2026-03-10T12:00:00Z");

  it("dentro da janela da UF", () => {
    expect(dentroDoPrazoDeCancelamento(autorizada, new Date("2026-03-11T11:00:00Z"), 24)).toBe(
      true,
    );
  });

  it("fora da janela", () => {
    expect(dentroDoPrazoDeCancelamento(autorizada, new Date("2026-03-11T13:00:00Z"), 24)).toBe(
      false,
    );
  });

  it("a janela vem da UF, e nao do codigo", () => {
    // Em 168 horas o mesmo cancelamento passa. Fixar 24 h no codigo recusaria
    // um cancelamento legitimo em estado com prazo maior.
    const depois = new Date("2026-03-14T12:00:00Z");
    expect(dentroDoPrazoDeCancelamento(autorizada, depois, 24)).toBe(false);
    expect(dentroDoPrazoDeCancelamento(autorizada, depois, 168)).toBe(true);
  });

  it("data invalida e recusada, e nao comparada", () => {
    // Toda comparacao com NaN e falsa, entao uma data corrompida diria "fora
    // do prazo" para uma nota de agora - e o operador nao teria como saber que
    // o problema era a data (CLAUDE.md, armadilhas de JavaScript).
    expect(() => dentroDoPrazoDeCancelamento(new Date("nao e data"), autorizada, 24)).toThrow(
      RangeError,
    );
    expect(() => dentroDoPrazoDeCancelamento(autorizada, autorizada, Number.NaN)).toThrow(
      RangeError,
    );
  });

  it("cancelar antes de autorizar nao passa", () => {
    expect(dentroDoPrazoDeCancelamento(autorizada, new Date("2026-03-10T11:00:00Z"), 24)).toBe(
      false,
    );
  });
});

describe("a chave de acesso", () => {
  const partes = {
    uf: "SP",
    emitidaEm: new Date("2026-03-10T12:00:00Z"),
    cnpj: "11222333000181",
    modelo: "55" as const,
    serie: 1,
    numero: 123,
    tipoDeEmissao: 1,
    codigoNumerico: "12345678",
  };

  it("monta os 44 digitos na ordem da legislacao", () => {
    const chave = montarChave(partes);
    expect(chave).toHaveLength(44);
    expect(chave.slice(0, 2)).toBe("35"); // cUF de SP
    expect(chave.slice(2, 6)).toBe("2603"); // AAMM
    expect(chave.slice(6, 20)).toBe("11222333000181");
    expect(chave.slice(20, 22)).toBe("55");
    expect(chave.slice(22, 25)).toBe("001");
    expect(chave.slice(25, 34)).toBe("000000123");
    expect(chaveValida(chave)).toBe(true);
  });

  it("o mes entra base UM, e nao base zero", () => {
    // `getUTCMonth` e base zero. Esquecer o +1 produz uma chave valida no
    // formato e errada no conteudo, e a rejeicao da SEFAZ nao fala do mes.
    expect(montarChave(partes).slice(4, 6)).toBe("03");
    expect(
      montarChave({ ...partes, emitidaEm: new Date("2026-01-05T00:00:00Z") }).slice(4, 6),
    ).toBe("01");
    expect(
      montarChave({ ...partes, emitidaEm: new Date("2026-12-05T00:00:00Z") }).slice(4, 6),
    ).toBe("12");
  });

  it("a leitura devolve exatamente o que a montagem colocou", () => {
    const lida = lerChave(montarChave(partes));
    expect(lida).toEqual({
      cUf: "35",
      ano: "26",
      mes: "03",
      cnpj: "11222333000181",
      modelo: "55",
      serie: 1,
      numero: 123,
      tipoDeEmissao: 1,
      codigoNumerico: "12345678",
    });
  });

  it("um digito trocado invalida a chave", () => {
    // E para isso que o DV existe: a chave digitada errada e recusada aqui, e
    // nao pela SEFAZ com um codigo numerico que nao fala de digitacao.
    const chave = montarChave(partes);
    const trocado = `${chave.slice(0, 10)}${chave[10] === "9" ? "8" : "9"}${chave.slice(11)}`;
    expect(chaveValida(trocado)).toBe(false);
    expect(() => lerChave(trocado)).toThrow(RangeError);
  });

  it("resto 0 e resto 1 dao digito verificador ZERO", () => {
    // Sem esse caso a conta produziria 10 ou 11 - dois digitos onde so cabe
    // um -, e a chave sairia com 45 caracteres ou truncada.
    const dv = digitoVerificador("1".repeat(43));
    expect(dv).toHaveLength(1);
    for (let i = 0; i < 40; i += 1) {
      const base = String(i).padStart(43, "0");
      expect(digitoVerificador(base)).toMatch(/^[0-9]$/);
    }
  });

  it("recusa UF sem codigo do IBGE e CNPJ malformado", () => {
    expect(() => montarChave({ ...partes, uf: "XX" })).toThrow(/IBGE/);
    expect(() => montarChave({ ...partes, cnpj: "123" })).toThrow(/CNPJ/);
    expect(() => montarChave({ ...partes, codigoNumerico: "123" })).toThrow(/8 digitos/);
    expect(() => montarChave({ ...partes, emitidaEm: new Date("x") })).toThrow(/data de emissao/);
  });

  it("as 27 UFs tem codigo", () => {
    expect(Object.keys(CODIGO_DA_UF)).toHaveLength(27);
  });

  it("o codigo numerico tem oito digitos e vem do gerador informado", () => {
    expect(novoCodigoNumerico(() => new Uint32Array([42]))).toBe("00000042");
    expect(novoCodigoNumerico()).toMatch(/^[0-9]{8}$/);
  });

  it("numero acima do que cabe e recusado, e nao truncado", () => {
    // Truncar produziria uma chave para OUTRA nota, com DV correto - o pior
    // resultado possivel, porque nada acusaria.
    expect(() => montarChave({ ...partes, numero: 1_000_000_000 })).toThrow(/numero/);
    expect(() => montarChave({ ...partes, serie: 1000 })).toThrow(/serie/);
  });
});
