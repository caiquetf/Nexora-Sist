import type { RegimeTributario } from "@nexora/contracts";

/**
 * A situacao tributaria do ICMS: CST ou CSOSN, e nunca os dois.
 *
 * Sao dois vocabularios que NAO se misturam, e o que decide qual vale e o
 * regime tributario da empresa (CRT), nao a operacao:
 *
 * - CSOSN (tres digitos, tabela do Simples): a mercadoria sai SEM ICMS
 *   destacado, porque o ICMS ja esta dentro da guia unica do Simples.
 * - CST (dois digitos, tabela B da NF-e): ICMS destacado normalmente.
 *
 * Errar aqui nao produz um numero errado. Produz uma nota que a SEFAZ AUTORIZA
 * - a validacao dela e de forma, e ambos os codigos sao validos em si - e que o
 * fisco glosa depois, com multa sobre o credito indevido que o cliente da nota
 * aproveitou. O erro chega meses depois, pelo cliente, e nao pelo sistema.
 *
 * Por isso a escolha nao e um campo livre: `situacaoPermitida` derruba a
 * combinacao antes de o XML existir.
 */

/** Tabela B da NF-e. ICMS destacado, regime normal. */
export const CST_ICMS = [
  "00", // tributada integralmente
  "10", // tributada e com cobranca do ICMS por substituicao tributaria
  "20", // com reducao de base de calculo
  "30", // isenta ou nao tributada e com cobranca do ICMS por ST
  "40", // isenta
  "41", // nao tributada
  "50", // suspensao
  "51", // diferimento
  "60", // ICMS cobrado anteriormente por substituicao tributaria
  "70", // com reducao de base e cobranca do ICMS por ST
  "90", // outras
] as const;
export type CstIcms = (typeof CST_ICMS)[number];

/** Tabela do Simples Nacional. Sem ICMS destacado. */
export const CSOSN = [
  "101", // tributada pelo Simples COM permissao de credito
  "102", // tributada pelo Simples SEM permissao de credito
  "103", // isencao do ICMS no Simples para faixa de receita bruta
  "201", // tributada com permissao de credito e com cobranca do ICMS por ST
  "202", // tributada sem permissao de credito e com cobranca do ICMS por ST
  "203", // isencao do ICMS para faixa de receita e com cobranca por ST
  "300", // imune
  "400", // nao tributada pelo Simples
  "500", // ICMS cobrado anteriormente por ST ou por antecipacao
  "900", // outros
] as const;
export type Csosn = (typeof CSOSN)[number];

/**
 * Origem da mercadoria (tabela A). Prefixa o CST/CSOSN no XML.
 *
 * 0 nacional; 1 estrangeira, importacao direta; 2 estrangeira, adquirida no
 * mercado interno; 3 nacional com conteudo de importacao acima de 40%; 4
 * nacional com processos produtivos basicos; 5 nacional com conteudo de
 * importacao ate 40%; 6 estrangeira de importacao direta sem similar nacional;
 * 7 estrangeira adquirida no mercado interno sem similar nacional; 8 nacional
 * com conteudo de importacao superior a 70%.
 */
export const ORIGENS = ["0", "1", "2", "3", "4", "5", "6", "7", "8"] as const;
export type OrigemDaMercadoria = (typeof ORIGENS)[number];

/**
 * O regime usa CSOSN, ou usa CST?
 *
 * O CRT 2 e o caso que se erra: "Simples Nacional - excesso de sublimite de
 * receita bruta" nao e um Simples com asterisco. Quem excedeu o sublimite
 * recolhe o ICMS PELAS REGRAS NORMAIS, fora da guia unica, e portanto destaca
 * ICMS e usa CST - exatamente como o regime normal. Trata-lo como Simples
 * emitiria a nota sem ICMS destacado, o cliente nao se creditaria do que tinha
 * direito, e a diferenca so apareceria na apuracao dele.
 *
 * O MEI (CRT 4) usa CSOSN: nao ha destaque de ICMS.
 */
export function usaCsosn(regime: RegimeTributario): boolean {
  return regime === "1" || regime === "4";
}

export function situacaoPermitida(regime: RegimeTributario, codigo: string): boolean {
  return usaCsosn(regime)
    ? (CSOSN as readonly string[]).includes(codigo)
    : (CST_ICMS as readonly string[]).includes(codigo);
}

/**
 * Confere a situacao contra o regime, e devolve a frase. `null` quando esta ok.
 *
 * A frase nomeia o vocabulario certo em vez de dizer "codigo invalido": quem
 * cadastrou 102 numa empresa de regime normal escolheu de uma tabela que nao e
 * a dele, e saber disso e o conserto.
 */
export function conferirSituacao(regime: RegimeTributario, codigo: string): string | null {
  if (situacaoPermitida(regime, codigo)) return null;

  const csosn = usaCsosn(regime);
  const outro = csosn ? (CST_ICMS as readonly string[]) : (CSOSN as readonly string[]);
  const daOutraTabela = outro.includes(codigo);

  if (daOutraTabela) {
    return csosn
      ? `"${codigo}" e um CST, e esta empresa e do Simples Nacional: use um CSOSN (tres digitos).`
      : `"${codigo}" e um CSOSN do Simples, e esta empresa apura o ICMS pelo regime normal: ` +
          `use um CST (dois digitos).`;
  }

  return csosn ? `"${codigo}" nao e um CSOSN valido.` : `"${codigo}" nao e um CST de ICMS valido.`;
}

/**
 * O codigo como ele vai no XML: origem + situacao.
 *
 * Concatenado aqui, e nao em cada ponto que monta o documento: sao dois campos
 * na tela e um so no XML, e a juncao feita em tres lugares diferentes seria
 * tres lugares para inverter a ordem.
 */
export function codigoNoXml(origem: OrigemDaMercadoria, situacao: string): string {
  return `${origem}${situacao}`;
}

/** A situacao implica cobranca de ICMS por substituicao tributaria? */
export function temSubstituicaoTributaria(codigo: string): boolean {
  return ["10", "30", "70", "201", "202", "203"].includes(codigo);
}

/**
 * A situacao implica que o ICMS ja foi cobrado ANTES, por ST ou antecipacao?
 *
 * Distinto de `temSubstituicaoTributaria`: la a nota RETEM o ST; aqui ela
 * apenas circula uma mercadoria cujo ST ja foi retido la atras. Confundir os
 * dois faz a revenda reter ST de novo sobre o que ja foi retido - o cliente
 * paga duas vezes o mesmo imposto.
 */
export function icmsJaRetidoAntes(codigo: string): boolean {
  return codigo === "60" || codigo === "500";
}
