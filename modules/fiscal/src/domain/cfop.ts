/**
 * CFOP: o codigo que diz o que a operacao E.
 *
 * Quatro digitos. O PRIMEIRO nao e livre - ele e funcao do sentido (entrada ou
 * saida) e do ambito (mesmo estado, outro estado, exterior):
 *
 *   entrada:  1 mesmo estado   2 outro estado   3 exterior
 *   saida:    5 mesmo estado   6 outro estado   7 exterior
 *
 * Por isso este arquivo existe. Um CFOP 5102 numa venda para outro estado nao
 * e um numero errado num campo: e uma nota que a SEFAZ rejeita, ou pior, que
 * ela AUTORIZA e o fisco glosa depois - porque 5102 declara operacao interna,
 * e a operacao interna tem aliquota e obrigacao acessoria diferentes. O digito
 * e derivavel do que ja se sabe da operacao, entao derivar e conferir e melhor
 * do que confiar no que foi digitado.
 *
 * Os tres ultimos digitos sao a NATUREZA (venda, devolucao, remessa,
 * transferencia). Esses nao se derivam: sao escolha de quem emite, e cada
 * empresa usa um conjunto pequeno. O que este modulo faz e recusar a
 * combinacao impossivel, nao adivinhar a natureza.
 */

export const SENTIDOS = ["entrada", "saida"] as const;
export type Sentido = (typeof SENTIDOS)[number];

export const AMBITOS = ["interna", "interestadual", "exterior"] as const;
export type Ambito = (typeof AMBITOS)[number];

const PRIMEIRO_DIGITO: Readonly<Record<Sentido, Readonly<Record<Ambito, string>>>> = Object.freeze({
  entrada: Object.freeze({ interna: "1", interestadual: "2", exterior: "3" }),
  saida: Object.freeze({ interna: "5", interestadual: "6", exterior: "7" }),
});

const DO_DIGITO: Readonly<Record<string, { sentido: Sentido; ambito: Ambito }>> = Object.freeze({
  "1": { sentido: "entrada", ambito: "interna" },
  "2": { sentido: "entrada", ambito: "interestadual" },
  "3": { sentido: "entrada", ambito: "exterior" },
  "5": { sentido: "saida", ambito: "interna" },
  "6": { sentido: "saida", ambito: "interestadual" },
  "7": { sentido: "saida", ambito: "exterior" },
});

/**
 * O ambito da operacao, a partir das duas UFs.
 *
 * `exterior` nao sai daqui: ele depende do destino ser outro PAIS, e a UF nao
 * carrega essa informacao. Quem emite operacao de exportacao informa o ambito
 * explicitamente - inferi-lo de "UF ausente" faria um cadastro incompleto
 * virar exportacao, calado.
 */
export function ambitoEntreUfs(origem: string, destino: string): Ambito {
  return origem === destino ? "interna" : "interestadual";
}

export interface OperacaoDoCfop {
  readonly sentido: Sentido;
  readonly ambito: Ambito;
}

export function cfopValido(cfop: string): boolean {
  return /^[123567][0-9]{3}$/.test(cfop);
}

/** O sentido e o ambito que o CFOP declara. Recusa o que nao for CFOP. */
export function leituraDoCfop(cfop: string): { sentido: Sentido; ambito: Ambito } {
  if (!cfopValido(cfop)) throw new RangeError(`CFOP invalido: "${cfop}"`);
  return DO_DIGITO[cfop[0]!]!;
}

/**
 * O CFOP correspondente a mesma natureza, no ambito informado.
 *
 * Serve para a tela oferecer o codigo certo quando a UF do destinatario muda:
 * 5102 vira 6102 quando a venda passa a ser para outro estado. Os tres ultimos
 * digitos sao preservados porque a natureza da operacao nao mudou - so o
 * ambito dela.
 *
 * A tabela oficial nao e perfeitamente simetrica (ha naturezas que existem num
 * ambito e nao no outro), entao isto e SUGESTAO para a tela, e nunca
 * substituto da conferencia: quem valida e `conferirCfop`, contra o CFOP que
 * de fato foi escolhido.
 */
export function cfopNoAmbito(cfop: string, ambito: Ambito): string {
  const { sentido } = leituraDoCfop(cfop);
  return cfopPara(cfop, { sentido, ambito });
}

/** O CFOP com a MESMA natureza, no sentido e no ambito da operacao informada. */
export function cfopPara(cfop: string, operacao: OperacaoDoCfop): string {
  if (!cfopValido(cfop)) throw new RangeError(`CFOP invalido: "${cfop}"`);
  return `${PRIMEIRO_DIGITO[operacao.sentido][operacao.ambito]}${cfop.slice(1)}`;
}

/**
 * Confere o CFOP contra o que a operacao de fato e, e devolve a frase.
 *
 * Devolve `null` quando esta certo. A frase diz o codigo esperado, e nao so
 * "CFOP invalido": quem esta com a nota na mao precisa saber o que colocar no
 * lugar, e "invalido" manda a pessoa procurar numa tabela de centenas de
 * linhas o que o sistema ja sabe.
 */
export function conferirCfop(cfop: string, operacao: OperacaoDoCfop): string | null {
  if (!cfopValido(cfop)) {
    return `"${cfop}" nao e um CFOP: sao quatro digitos comecando por 1, 2, 3, 5, 6 ou 7.`;
  }

  const declarado = leituraDoCfop(cfop);
  const esperado = cfopPara(cfop, operacao);

  if (declarado.sentido !== operacao.sentido) {
    return (
      `O CFOP ${cfop} e de ${declarado.sentido}, e esta operacao e de ` +
      `${operacao.sentido}. Use ${esperado}.`
    );
  }

  if (declarado.ambito !== operacao.ambito) {
    return (
      `O CFOP ${cfop} declara operacao ${rotuloDoAmbito(declarado.ambito)}, e esta e ` +
      `${rotuloDoAmbito(operacao.ambito)}. Use ${esperado}.`
    );
  }

  return null;
}

function rotuloDoAmbito(ambito: Ambito): string {
  return ambito === "interna"
    ? "dentro do estado"
    : ambito === "interestadual"
      ? "para outro estado"
      : "para o exterior";
}
