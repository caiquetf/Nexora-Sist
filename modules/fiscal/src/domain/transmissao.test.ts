import { describe, expect, it } from "vitest";
import { ESTADOS_DO_DOCUMENTO, transicaoPermitida } from "./documento.js";
import {
  estadoDepoisDaTransmissao,
  exigeConsulta,
  fraseParaOperador,
  indicaDuplicidade,
  type ResultadoDaTransmissao,
} from "./transmissao.js";

const AUTORIZADO: ResultadoDaTransmissao = {
  tipo: "autorizado",
  protocolo: "135260000123456",
  chave: "3".repeat(44),
  autorizadoEm: new Date("2026-03-10T12:00:00Z"),
  codigo: "100",
  mensagem: "Autorizado o uso da NF-e",
  xml: "<nfeProc/>",
};

const REJEITADO: ResultadoDaTransmissao = {
  tipo: "rejeitado",
  codigo: "539",
  mensagem: "Duplicidade de NF-e com diferenca na chave de acesso",
};

const DENEGADO: ResultadoDaTransmissao = {
  tipo: "denegado",
  codigo: "302",
  mensagem: "Rejeicao: Irregularidade fiscal do destinatario",
};

const INDETERMINADO: ResultadoDaTransmissao = {
  tipo: "indeterminado",
  motivo: "tempo esgotado ao falar com o sidecar",
};

describe("o que a SEFAZ respondeu", () => {
  it("cada resposta leva o documento ao estado certo", () => {
    expect(estadoDepoisDaTransmissao(AUTORIZADO)).toBe("autorizado");
    expect(estadoDepoisDaTransmissao(REJEITADO)).toBe("rejeitado");
    expect(estadoDepoisDaTransmissao(DENEGADO)).toBe("denegado");
  });

  it("SEM RESPOSTA nao mexe no documento - e este e o caso que duplica nota", () => {
    // O defeito classico de integracao fiscal: a transmissao expira, o codigo
    // trata como falha, alguem manda de novo, e a primeira tinha sido
    // autorizada. Devolver `rejeitado` aqui seria a mentira que autoriza o
    // reenvio, entao o unico valor honesto e `null`.
    expect(estadoDepoisDaTransmissao(INDETERMINADO)).toBeNull();
    expect(exigeConsulta(INDETERMINADO)).toBe(true);
  });

  it("so o indeterminado exige consulta; os outros ja sao a resposta", () => {
    for (const resultado of [AUTORIZADO, REJEITADO, DENEGADO]) {
      expect({ tipo: resultado.tipo, consulta: exigeConsulta(resultado) }).toEqual({
        tipo: resultado.tipo,
        consulta: false,
      });
    }
  });

  it("todo estado que a transmissao produz e alcancavel a partir de transmitido", () => {
    // Se a resposta levasse a um estado que a maquina nao aceita a partir de
    // `transmitido`, a transicao seria recusada DEPOIS de a SEFAZ ja ter
    // respondido - e o documento ficaria preso, com a resposta perdida.
    for (const resultado of [AUTORIZADO, REJEITADO, DENEGADO]) {
      const destino = estadoDepoisDaTransmissao(resultado);
      expect({ tipo: resultado.tipo, ok: transicaoPermitida("transmitido", destino!) }).toEqual({
        tipo: resultado.tipo,
        ok: true,
      });
    }
  });

  it("nenhuma resposta leva a um estado que nao existe", () => {
    const conhecidos = new Set<string>(ESTADOS_DO_DOCUMENTO);
    for (const resultado of [AUTORIZADO, REJEITADO, DENEGADO]) {
      expect(conhecidos.has(estadoDepoisDaTransmissao(resultado)!)).toBe(true);
    }
  });
});

describe("a frase que o operador le", () => {
  it("a rejeicao diz que o numero e o mesmo", () => {
    // Sem isso, quem le "recusado" emite outra nota - e o numero anterior fica
    // sem destino, abrindo lacuna na sequencia.
    expect(fraseParaOperador(REJEITADO)).toContain("o número da nota é o mesmo");
  });

  it("a denegacao diz que nao se cancela e manda emitir outra", () => {
    const frase = fraseParaOperador(DENEGADO);
    expect(frase).toContain("não pode ser usada nem cancelada");
    expect(frase).toContain("Emita outra");
  });

  it("a ausencia de resposta PROIBE retransmitir, com todas as letras", () => {
    const frase = fraseParaOperador(INDETERMINADO);
    expect(frase).toContain("PODE ter sido autorizada");
    expect(frase).toContain("não transmita de novo");
    expect(frase).toContain("Consulte");
  });

  it("a autorizacao traz o protocolo, que e o que se guarda", () => {
    expect(fraseParaOperador(AUTORIZADO)).toContain("135260000123456");
  });

  it("nenhuma frase manda simplesmente tentar de novo", () => {
    // A metade adversaria: "tente novamente" e o conselho que duplica a nota, e
    // ele nao pode aparecer em resposta nenhuma.
    for (const resultado of [AUTORIZADO, REJEITADO, DENEGADO, INDETERMINADO]) {
      expect(fraseParaOperador(resultado)).not.toMatch(/tente novamente/i);
    }
  });
});

describe("os codigos que dizem 'ja existe'", () => {
  it("204 e 539 sao duplicidade, e nao rejeicao comum", () => {
    // Le-los como rejeicao comum faria a tela mandar "corrija e tente de novo"
    // para uma nota que ja esta autorizada. O conserto e consultar.
    expect(indicaDuplicidade("204")).toBe(true);
    expect(indicaDuplicidade("539")).toBe(true);
  });

  it("aceita o codigo com zeros a esquerda, como alguns retornos trazem", () => {
    expect(indicaDuplicidade("0204")).toBe(true);
  });

  it("uma rejeicao comum nao e confundida com duplicidade", () => {
    for (const codigo of ["225", "302", "539 ", "20", "2040"]) {
      expect({ codigo, dup: indicaDuplicidade(codigo.trim()) }).toEqual({
        codigo,
        dup: codigo.trim() === "539",
      });
    }
  });
});

describe("a consulta por chave", () => {
  it("chave que a SEFAZ nao conhece devolve o documento para pendente", async () => {
    // A nota nunca chegou, e o numero continua livre do lado de la: da para
    // transmitir de novo, com o MESMO numero.
    const { estadoDepoisDaConsulta } = await import("./transmissao.js");
    expect(estadoDepoisDaConsulta({ tipo: "inexistente" })).toBe("pendente");
  });

  it("essa volta NAO existe por nenhum outro caminho", async () => {
    // Voltar de `transmitido` sem a prova da consulta e retransmitir as cegas.
    const { estadoDepoisDaTransmissao } = await import("./transmissao.js");
    expect(estadoDepoisDaTransmissao({ tipo: "indeterminado", motivo: "x" })).toBeNull();
  });

  it("a consulta resolve os demais estados de uma vez", async () => {
    const { estadoDepoisDaConsulta } = await import("./transmissao.js");
    expect(estadoDepoisDaConsulta({ tipo: "autorizado" })).toBe("autorizado");
    expect(estadoDepoisDaConsulta({ tipo: "cancelado" })).toBe("cancelado");
    expect(estadoDepoisDaConsulta({ tipo: "denegado" })).toBe("denegado");
    expect(estadoDepoisDaConsulta({ tipo: "indeterminado" })).toBeNull();
  });
});
