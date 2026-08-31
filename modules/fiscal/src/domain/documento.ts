/**
 * O CICLO DE VIDA de um documento fiscal, e o que nele nao volta atras.
 *
 * Diferente de um pedido ou de uma venda, um documento fiscal tem um terceiro
 * na conversa - a SEFAZ - e alguns estados dela sao definitivos de um jeito que
 * nenhum estado interno e. Errar aqui nao produz um registro estranho na tela:
 * produz um numero de nota que a fiscalizacao cobra, meses depois.
 *
 * ---------------------------------------------------------------------------
 * A regra que atravessa este arquivo inteiro
 * ---------------------------------------------------------------------------
 *
 * O NUMERO NUNCA E REAPROVEITADO.
 *
 * Assim que um documento existe com numero, aquele numero e dele para sempre -
 * mesmo rejeitado, mesmo denegado, mesmo cancelado. Devolver o numero para a
 * sequencia produziria duas notas com o mesmo numero na mesma serie, que a
 * SEFAZ recusa na segunda e o fisco le como a primeira tendo sido substituida.
 *
 * Por isso `rejeitado` volta para `pendente` com o MESMO numero: o caminho
 * legal do documento recusado e corrigir e retransmitir, e nao emitir outro. E
 * por isso um numero que nunca chegou a ser usado se resolve por INUTILIZACAO -
 * um pedido explicito a SEFAZ - e nao apagando a linha.
 */

export const ESTADOS_DO_DOCUMENTO = [
  /** Sendo montado. Ainda SEM numero: numerar aqui gastaria numero em rascunho. */
  "rascunho",
  /** Numerado e pronto para ir. Do ponto de vista fiscal, o numero ja e dele. */
  "pendente",
  /** Enviado, sem resposta ainda. O estado perigoso - ver abaixo. */
  "transmitido",
  /** Autorizado pela SEFAZ, com protocolo. E uma nota valida. */
  "autorizado",
  /** Recusado por erro corrigivel. Volta para `pendente`, com o mesmo numero. */
  "rejeitado",
  /** Recusado por irregularidade do destinatario ou do emitente. Terminal. */
  "denegado",
  /** Foi autorizado e depois cancelado, dentro do prazo legal. Terminal. */
  "cancelado",
  /** O numero foi queimado junto a SEFAZ sem nunca ter virado nota. Terminal. */
  "inutilizado",
] as const;

export type EstadoDoDocumento = (typeof ESTADOS_DO_DOCUMENTO)[number];

/**
 * As transicoes permitidas.
 *
 * Tudo o que nao esta aqui e recusado. Fechado de proposito: um estado novo
 * chega por esta tabela, e nao por um `if` espalhado no servico.
 */
const TRANSICOES: Readonly<Record<EstadoDoDocumento, readonly EstadoDoDocumento[]>> = Object.freeze(
  {
    rascunho: ["pendente"],
    // Um pendente que nunca sera enviado se resolve INUTILIZANDO o numero: ele
    // ja foi tirado da sequencia, e a sequencia nao anda para tras.
    pendente: ["transmitido", "inutilizado"],
    // `pendente` esta aqui por UM caminho so: a consulta por chave voltou
    // `inexistente`, ou seja, a SEFAZ nunca recebeu esta nota e o numero
    // continua livre do lado de la. Fora dessa prova, voltar de `transmitido`
    // seria retransmitir as cegas - e e assim que se duplica nota. Quem faz a
    // volta e `estadoDepoisDaConsulta`, e nenhum outro caminho do servico chega
    // a esta transicao.
    transmitido: ["autorizado", "rejeitado", "denegado", "pendente"],
    // O caminho legal do recusado: corrigir e mandar de novo, MESMO numero.
    rejeitado: ["pendente", "inutilizado"],
    autorizado: ["cancelado"],
    // Os quatro terminais. `denegado` esta aqui e nao aceita nem cancelamento nem
    // inutilizacao - ver `motivoDeNaoPoder`.
    denegado: [],
    cancelado: [],
    inutilizado: [],
  },
);

export function transicaoPermitida(de: EstadoDoDocumento, para: EstadoDoDocumento): boolean {
  return TRANSICOES[de].includes(para);
}

export function destinosDe(estado: EstadoDoDocumento): readonly EstadoDoDocumento[] {
  return TRANSICOES[estado];
}

export function ehTerminal(estado: EstadoDoDocumento): boolean {
  return TRANSICOES[estado].length === 0;
}

/**
 * O documento ainda pode ser EDITADO?
 *
 * So antes de existir numero. Depois de numerado, mexer nos itens mudaria o
 * conteudo de um numero que a SEFAZ pode ja ter visto - e o `rejeitado` e a
 * excecao proposital: e exatamente para corrigir que ele volta.
 */
export function aceitaEdicao(estado: EstadoDoDocumento): boolean {
  return estado === "rascunho" || estado === "rejeitado";
}

/**
 * A frase que explica a recusa, ou `null` quando a transicao vale.
 *
 * Frase e nao booleano porque quem opera precisa saber o que fazer, e as
 * respostas sao diferentes: "consulte a SEFAZ", "inutilize o numero",
 * "denegada nao se cancela". Um `false` mandaria a pessoa adivinhar.
 */
export function motivoDeNaoPoder(de: EstadoDoDocumento, para: EstadoDoDocumento): string | null {
  if (transicaoPermitida(de, para)) return null;

  // Denegada e o caso que mais gera tentativa errada: parece cancelavel, e nao
  // e. A nota nunca foi autorizada, entao nao ha o que cancelar; e o numero
  // tambem nao se inutiliza, porque para a SEFAZ ele FOI usado.
  if (de === "denegado") {
    return (
      "Uma nota denegada não é cancelada nem inutilizada: ela nunca foi autorizada, " +
      "e o número já consta como usado na SEFAZ. Emita outra nota."
    );
  }

  if (de === "cancelado" || de === "inutilizado") {
    return `Documento ${de}: não há transição a partir daqui.`;
  }

  if (de === "transmitido") {
    return (
      "O documento está transmitido e ainda sem resposta da SEFAZ. Consulte a " +
      "situação pela chave de acesso — retransmitir às cegas duplicaria o envio."
    );
  }

  if (para === "cancelado") {
    return "Só uma nota AUTORIZADA pode ser cancelada.";
  }

  if (para === "inutilizado") {
    return (
      "Só um número que nunca virou nota pode ser inutilizado — um documento " +
      "pendente ou rejeitado."
    );
  }

  return `Transição inválida: de "${de}" para "${para}".`;
}

/**
 * O documento CONSUMIU o numero da serie?
 *
 * Todo estado a partir de `pendente`, inclusive os que deram errado. E o que
 * garante a sequencia sem lacuna que a fiscalizacao cobra: a serie so tem
 * buraco onde houver inutilizacao registrada, e nunca por linha que sumiu.
 */
export function consumiuNumero(estado: EstadoDoDocumento): boolean {
  return estado !== "rascunho";
}

/** A nota vale como documento fiscal perante terceiros? */
export function ehValida(estado: EstadoDoDocumento): boolean {
  return estado === "autorizado";
}

/**
 * O prazo de cancelamento ainda esta aberto?
 *
 * A janela vem de FORA porque ela e da UF, e nao do software: sao 24 horas na
 * maioria dos estados e diferente em alguns. Fixa-la no codigo faria o sistema
 * recusar um cancelamento legitimo em um estado, ou aceitar um vencido em
 * outro - e o segundo e pior, porque a SEFAZ recusa e o operador ja avisou o
 * cliente de que cancelou.
 *
 * Recusa `Invalid Date` em vez de deixar a comparacao passar: no JavaScript
 * toda comparacao com `NaN` e falsa, entao uma data corrompida diria "fora do
 * prazo" para uma nota de agora (CLAUDE.md, armadilhas).
 */
export function dentroDoPrazoDeCancelamento(
  autorizadoEm: Date,
  agora: Date,
  janelaEmHoras: number,
): boolean {
  if (Number.isNaN(autorizadoEm.getTime()) || Number.isNaN(agora.getTime())) {
    throw new RangeError("data invalida ao conferir o prazo de cancelamento");
  }
  if (!Number.isFinite(janelaEmHoras) || janelaEmHoras <= 0) {
    throw new RangeError(`janela de cancelamento invalida: ${janelaEmHoras}`);
  }
  const decorridoEmHoras = (agora.getTime() - autorizadoEm.getTime()) / 3_600_000;
  return decorridoEmHoras >= 0 && decorridoEmHoras <= janelaEmHoras;
}

/**
 * Modelos de documento que este modulo emite.
 *
 * Os codigos sao os da propria legislacao, pelo mesmo motivo do CRT e do CST:
 * um vocabulario proprio seria mais um lugar para traduzir errado.
 */
export const MODELOS = ["55", "65"] as const;
export type ModeloFiscal = (typeof MODELOS)[number];

export const ROTULO_DO_MODELO: Readonly<Record<ModeloFiscal, string>> = Object.freeze({
  "55": "NF-e",
  "65": "NFC-e",
});

/**
 * Ambiente da emissao.
 *
 * `2` e homologacao, e nao um detalhe de configuracao: nota emitida em
 * homologacao NAO tem valor fiscal, e a legislacao exige que o destinatario
 * saia como "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL".
 * Guardar o ambiente NA LINHA do documento - e nao so na configuracao da serie -
 * e o que permite dizer, depois, em qual ambiente aquela nota especifica saiu.
 */
export const AMBIENTES = ["1", "2"] as const;
export type AmbienteFiscal = (typeof AMBIENTES)[number];

export const ROTULO_DO_AMBIENTE: Readonly<Record<AmbienteFiscal, string>> = Object.freeze({
  "1": "Produção",
  "2": "Homologação — sem valor fiscal",
});

/**
 * Os eventos que se registram contra um documento.
 *
 * Append-only: o historico do documento perante a SEFAZ e feito de fatos com
 * protocolo e data, e reescrever um deles apagaria a prova de que aconteceu.
 */
export const TIPOS_DE_EVENTO = [
  "autorizacao",
  "rejeicao",
  "denegacao",
  "cancelamento",
  "carta_de_correcao",
  "inutilizacao",
] as const;
export type TipoDeEvento = (typeof TIPOS_DE_EVENTO)[number];

/** O estado que o documento assume quando o evento e registrado, se algum. */
export const ESTADO_DEPOIS_DO_EVENTO: Readonly<Record<TipoDeEvento, EstadoDoDocumento | null>> =
  Object.freeze({
    autorizacao: "autorizado",
    rejeicao: "rejeitado",
    denegacao: "denegado",
    cancelamento: "cancelado",
    // A carta de correcao NAO muda o estado: a nota segue autorizada, e a carta
    // e um documento a mais amarrado a ela. Trata-la como transicao apagaria a
    // autorizacao original da linha do tempo.
    carta_de_correcao: null,
    inutilizacao: "inutilizado",
  });
