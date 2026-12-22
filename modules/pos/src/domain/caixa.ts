/**
 * O caixa: o turno de trabalho de um operador num terminal.
 *
 * Uma sessao comeca com o fundo de troco contado, recebe vendas, sangrias e
 * suprimentos, e termina com a gaveta contada de novo. O que importa nao e o
 * saldo em si - e a DIFERENCA entre o que deveria estar la e o que estava.
 *
 * Essa diferenca e a razao de o modulo existir. Um PDV que nao a apura e uma
 * tela de venda rapida; um que a apura e um controle de caixa.
 */

import { paraInteiro, paraTexto } from "@nexora/core";

/**
 * Os estados de uma sessao, e por que sao apenas dois.
 *
 * Nao ha "em conferencia" nem "pendente": o turno esta aberto - recebendo
 * movimento - ou fechado, com o contado ja registrado. Um terceiro estado
 * intermediario permitiria uma gaveta que nao aceita venda e ainda nao foi
 * conferida, e ninguem saberia dizer de quem ela e.
 */
export const ESTADOS_DA_SESSAO = ["open", "closed"] as const;
export type EstadoDaSessao = (typeof ESTADOS_DA_SESSAO)[number];

export function aceitaMovimento(estado: EstadoDaSessao): boolean {
  return estado === "open";
}

/**
 * Sangria e suprimento, e o sentido de cada um.
 *
 * O sentido esta no NOME, e o valor e sempre positivo - a mesma decisao do
 * livro de estoque. Um tipo unico que fosse para os dois lados obrigaria o
 * valor a carregar sinal, e valor com sinal e a origem classica do movimento
 * que some da soma: um `-50` digitado num suprimento vira sangria e nada acusa.
 *
 *   withdrawal  sangria: dinheiro SAI da gaveta (vai para o cofre, para o banco)
 *   supply      suprimento: dinheiro ENTRA (troco, reforco de caixa)
 */
export const TIPOS_DE_MOVIMENTO = ["withdrawal", "supply"] as const;
export type TipoDeMovimento = (typeof TIPOS_DE_MOVIMENTO)[number];

/** Suprimento soma; sangria subtrai. A mesma regra que a conferencia aplica. */
export function ehEntrada(tipo: TipoDeMovimento): boolean {
  return tipo === "supply";
}

/**
 * As formas de pagamento, e a que so importa para a gaveta.
 *
 * `cash` e a unica que muda o dinheiro FISICO no caixa. Cartao, pix e as
 * demais entram pelo banco e nao pela gaveta: conta-las na conferencia faria
 * toda sessao fechar com sobra do valor exato das vendas eletronicas - e o
 * operador procuraria por horas um dinheiro que nunca esteve ali.
 */
export const FORMAS_DE_PAGAMENTO = [
  "cash",
  "debit",
  "credit",
  "pix",
  "voucher",
  "other",
  // O credito de uma troca feita agora. Quem lanca e o SERVIDOR, com o valor
  // que ele mesmo apurou: a tela nunca manda esta forma.
  "exchange",
  // O credito na loja que sobrou de uma troca anterior.
  "store_credit",
  // O crediario: o cliente leva e paga depois.
  "account",
] as const;

/** As formas que a tela pode mandar. `exchange` so o servidor lanca. */
export const FORMAS_DO_OPERADOR = [
  "cash",
  "debit",
  "credit",
  "pix",
  "voucher",
  "other",
  "store_credit",
  "account",
] as const satisfies readonly FormaDePagamento[];

/** As formas que mexem na conta do cliente, e por isso exigem cliente identificado. */
export const FORMAS_DA_CONTA: readonly FormaDePagamento[] = Object.freeze([
  "store_credit",
  "account",
]);
export type FormaDePagamento = (typeof FORMAS_DE_PAGAMENTO)[number];

export function afetaGaveta(forma: FormaDePagamento): boolean {
  return forma === "cash";
}

/**
 * As formas que mexem na gaveta, como LISTA - para a consulta filtrar no banco.
 *
 * Derivada de `afetaGaveta`, e nao escrita a mao: uma segunda lista com os
 * mesmos nomes divergiria da funcao no dia em que uma forma nova aparecesse, e
 * a divergencia apareceria como caixa que nao fecha, sem erro nenhum.
 */
export const FORMAS_EM_ESPECIE: readonly FormaDePagamento[] = Object.freeze(
  FORMAS_DE_PAGAMENTO.filter(afetaGaveta),
);

/**
 * Troco: o que se devolve quando o cliente paga a mais EM DINHEIRO.
 *
 * So o dinheiro admite troco. Ninguem passa cartao de 50 numa compra de 30 e
 * recebe 20 de volta - e aceitar isso aqui produziria uma sangria silenciosa
 * que nao aparece em movimento nenhum.
 */
export function trocoDe(
  pagamentos: readonly { readonly forma: FormaDePagamento; readonly valor: string }[],
  total: string,
): string {
  const emDinheiro = pagamentos
    .filter((p) => afetaGaveta(p.forma))
    .reduce((soma, p) => soma + paraInteiro(p.valor), 0n);
  const outras = pagamentos
    .filter((p) => !afetaGaveta(p.forma))
    .reduce((soma, p) => soma + paraInteiro(p.valor), 0n);

  const aPagar = paraInteiro(total);
  // O que as outras formas cobriram nao gera troco: elas sao pelo valor exato.
  if (outras > aPagar) {
    throw new RangeError(
      "Pagamento eletrônico acima do total: cartão e pix não devolvem troco. Ajuste o valor.",
    );
  }
  const faltaDepoisDasOutras = aPagar - outras;
  const troco = emDinheiro - faltaDepoisDasOutras;
  return paraTexto(troco > 0n ? troco : 0n);
}

/** O pagamento cobre o total? Falta quanto? */
export function faltaPagar(
  pagamentos: readonly { readonly forma: FormaDePagamento; readonly valor: string }[],
  total: string,
): string {
  const pago = pagamentos.reduce((soma, p) => soma + paraInteiro(p.valor), 0n);
  const falta = paraInteiro(total) - pago;
  return paraTexto(falta > 0n ? falta : 0n);
}

export interface ConferenciaDeCaixa {
  /** O fundo de troco com que a sessao abriu. */
  readonly abertura: string;
  /** O que entrou em DINHEIRO pelas vendas. */
  readonly vendasEmEspecie: string;
  /** O que entrou pelas demais formas. Nao mexe na gaveta. */
  readonly vendasEletronicas: string;
  readonly suprimentos: string;
  readonly sangrias: string;
  /** O troco devolvido: sai da gaveta e nao aparece como sangria. */
  readonly trocos: string;
  /** `abertura + vendas em especie + suprimentos - sangrias - trocos`. */
  readonly esperado: string;
  /** O que o operador contou. `null` enquanto a sessao esta aberta. */
  readonly contado: string | null;
  /** `contado - esperado`. Negativo e falta; positivo, sobra. */
  readonly diferenca: string | null;
}

/**
 * A conta do fechamento.
 *
 * O esperado e DERIVADO: soma dos fatos que a sessao registrou. Nao existe
 * coluna "saldo do caixa" que a aplicacao va incrementando - seria mais um
 * numero para divergir dos movimentos que o originaram, e no dia em que
 * divergisse ninguem saberia qual dos dois esta certo (CLAUDE.md, defeito 4).
 *
 * O troco entra como saida, e essa e a linha que mais se esquece: ele sai da
 * gaveta sem ser sangria. Sem descontá-lo, toda sessao fecharia com falta
 * exatamente igual ao troco do dia, e o operador seria acusado de um dinheiro
 * que ele devolveu ao cliente na frente de todo mundo.
 */
export function conferirCaixa(entrada: {
  readonly abertura: string;
  readonly vendasEmEspecie: string;
  readonly vendasEletronicas: string;
  readonly suprimentos: string;
  readonly sangrias: string;
  readonly trocos: string;
  readonly contado?: string | null;
}): ConferenciaDeCaixa {
  const esperado =
    paraInteiro(entrada.abertura) +
    paraInteiro(entrada.vendasEmEspecie) +
    paraInteiro(entrada.suprimentos) -
    paraInteiro(entrada.sangrias) -
    paraInteiro(entrada.trocos);

  const contado = entrada.contado == null ? null : paraInteiro(entrada.contado);

  return {
    abertura: paraTexto(paraInteiro(entrada.abertura)),
    vendasEmEspecie: paraTexto(paraInteiro(entrada.vendasEmEspecie)),
    vendasEletronicas: paraTexto(paraInteiro(entrada.vendasEletronicas)),
    suprimentos: paraTexto(paraInteiro(entrada.suprimentos)),
    sangrias: paraTexto(paraInteiro(entrada.sangrias)),
    trocos: paraTexto(paraInteiro(entrada.trocos)),
    esperado: paraTexto(esperado),
    contado: contado === null ? null : paraTexto(contado),
    diferenca: contado === null ? null : paraTexto(contado - esperado),
  };
}

/**
 * A diferenca e grande o bastante para exigir uma justificativa?
 *
 * O limite vem de fora - e configuracao da empresa, nao regra do produto: uma
 * padaria e uma concessionaria nao tem a mesma nocao de "diferenca relevante".
 * Zero significa que qualquer diferenca exige justificativa.
 */
export function exigeJustificativa(diferenca: string, tolerancia: string): boolean {
  const valor = paraInteiro(diferenca);
  const absoluto = valor < 0n ? -valor : valor;
  return absoluto > paraInteiro(tolerancia);
}
