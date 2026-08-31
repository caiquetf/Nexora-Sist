import type { EstadoDoDocumento } from "./documento.js";

/**
 * O QUE A SEFAZ RESPONDEU - incluindo "nao sei".
 *
 * ---------------------------------------------------------------------------
 * A razao de este arquivo existir
 * ---------------------------------------------------------------------------
 *
 * Toda integracao fiscal tem o mesmo defeito, e ele custa nota duplicada:
 * a transmissao expira, o codigo trata o tempo esgotado como FALHA, alguem
 * manda de novo - e a primeira tinha sido autorizada. Agora ha duas notas para
 * a mesma venda, e a segunda so pode ser cancelada, com justificativa, dentro
 * do prazo.
 *
 * Tempo esgotado NAO E FALHA. E ausencia de resposta, que e uma terceira
 * categoria: o documento pode estar autorizado, rejeitado, ou nem ter chegado.
 * A unica saida honesta e CONSULTAR pela chave - nunca reenviar.
 *
 * Por isso `indeterminado` e um resultado de primeira classe aqui, e nao um
 * `catch` no chamador: um erro lancado convida ao retry, e o retry e
 * exatamente o que nao pode acontecer.
 */

export type ResultadoDaTransmissao =
  | {
      readonly tipo: "autorizado";
      readonly protocolo: string;
      readonly chave: string;
      readonly autorizadoEm: Date;
      readonly codigo: string;
      readonly mensagem: string;
      readonly xml: string;
    }
  | {
      /** Erro corrigivel. O documento volta a ser editavel, com o mesmo numero. */
      readonly tipo: "rejeitado";
      readonly codigo: string;
      readonly mensagem: string;
    }
  | {
      /** Irregularidade do emitente ou do destinatario. Terminal. */
      readonly tipo: "denegado";
      readonly codigo: string;
      readonly mensagem: string;
      readonly chave?: string;
    }
  | {
      /**
       * Sem resposta. O documento PODE estar autorizado.
       *
       * Nao carrega codigo da SEFAZ porque nao houve resposta dela: o que ha e
       * o motivo tecnico (tempo esgotado, conexao recusada), e ele serve para o
       * log, nunca para decidir.
       */
      readonly tipo: "indeterminado";
      readonly motivo: string;
    };

export type ResultadoDeEvento =
  | {
      readonly tipo: "aceito";
      readonly protocolo: string;
      readonly codigo: string;
      readonly mensagem: string;
      readonly xml: string;
    }
  | { readonly tipo: "recusado"; readonly codigo: string; readonly mensagem: string }
  | { readonly tipo: "indeterminado"; readonly motivo: string };

/**
 * Em que estado o documento fica depois da resposta.
 *
 * `null` significa NAO MEXA: e o que devolve para `indeterminado`, e a
 * diferenca entre `null` e um estado e a diferenca entre "continua transmitido,
 * consulte" e "resolvido". Devolver `rejeitado` aqui seria a mentira que
 * autoriza o reenvio.
 */
export function estadoDepoisDaTransmissao(
  resultado: ResultadoDaTransmissao,
): EstadoDoDocumento | null {
  switch (resultado.tipo) {
    case "autorizado":
      return "autorizado";
    case "rejeitado":
      return "rejeitado";
    case "denegado":
      return "denegado";
    case "indeterminado":
      return null;
  }
}

/**
 * O que a CONSULTA por chave diz sobre o estado do documento.
 *
 * E a saida do `indeterminado`, e a unica. O caso que so existe aqui e
 * `inexistente`: a SEFAZ nao conhece a chave, entao a nota nunca chegou e o
 * numero continua livre do lado de la - o documento volta para `pendente` e
 * pode ser transmitido de novo, com o MESMO numero.
 *
 * Essa volta nao esta disponivel por nenhum outro caminho, e e de proposito:
 * voltar de `transmitido` sem a prova da consulta e exatamente retransmitir as
 * cegas.
 */
export function estadoDepoisDaConsulta(situacao: {
  readonly tipo: "autorizado" | "cancelado" | "denegado" | "inexistente" | "indeterminado";
}): EstadoDoDocumento | null {
  switch (situacao.tipo) {
    case "autorizado":
      return "autorizado";
    case "cancelado":
      return "cancelado";
    case "denegado":
      return "denegado";
    case "inexistente":
      return "pendente";
    case "indeterminado":
      return null;
  }
}

/** O resultado exige consulta pela chave antes de qualquer nova tentativa? */
export function exigeConsulta(resultado: ResultadoDaTransmissao | ResultadoDeEvento): boolean {
  return resultado.tipo === "indeterminado";
}

/**
 * A frase para quem esta com o cliente na frente.
 *
 * Escrita para o operador, e nao para o log: ela precisa dizer o que aconteceu
 * com a nota DELE e o que fazer agora. "Erro na transmissao" mandaria a pessoa
 * tentar de novo, que e o unico caminho que nao pode ser seguido.
 */
export function fraseParaOperador(resultado: ResultadoDaTransmissao): string {
  switch (resultado.tipo) {
    case "autorizado":
      return `Nota autorizada. Protocolo ${resultado.protocolo}.`;
    case "rejeitado":
      return `A SEFAZ recusou (${resultado.codigo}): ${resultado.mensagem}. Corrija e transmita de novo — o número da nota é o mesmo.`;
    case "denegado":
      return `A SEFAZ denegou (${resultado.codigo}): ${resultado.mensagem}. Esta nota não pode ser usada nem cancelada, e o número já consta como consumido. Emita outra.`;
    case "indeterminado":
      return (
        "A SEFAZ não respondeu a tempo. A nota PODE ter sido autorizada — " +
        "não transmita de novo. Consulte a situação pela chave de acesso."
      );
  }
}

/**
 * Codigos de rejeicao que na verdade dizem "ja existe".
 *
 * Quando a consulta nao esta disponivel e o operador retransmite mesmo assim, a
 * SEFAZ responde com um destes - e le-los como rejeicao comum faria a tela
 * mandar "corrija e tente de novo" para uma nota que ja esta autorizada. O
 * conserto e consultar, e nao corrigir.
 *
 *   204  duplicidade de NF-e (a chave ja consta)
 *   539  duplicidade com diferenca na chave de acesso
 */
const DUPLICIDADE = new Set(["204", "539"]);

export function indicaDuplicidade(codigo: string): boolean {
  return DUPLICIDADE.has(codigo.replace(/^0+/, "").padStart(3, "0"));
}
