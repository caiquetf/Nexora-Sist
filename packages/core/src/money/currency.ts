/**
 * Casas decimais por moeda, conforme ISO 4217.
 *
 * A maioria das moedas usa 2 casas. As excecoes abaixo sao reais e quebram
 * qualquer sistema que assuma 2: o iene nao tem centavos, e o dinar kuwaitiano
 * tem tres casas. Arredondar um valor em JPY para 2 casas produz um numero que
 * nao existe naquela moeda.
 */
const CURRENCY_DECIMALS: Readonly<Record<string, number>> = Object.freeze({
  // zero casas
  JPY: 0,
  KRW: 0,
  VND: 0,
  IDR: 0,
  UGX: 0,
  RWF: 0,
  GNF: 0,
  BIF: 0,
  XOF: 0,
  XAF: 0,
  CLP: 0,
  PYG: 0,
  // tres casas
  KWD: 3,
  BHD: 3,
  OMR: 3,
  JOD: 3,
  TND: 3,
  IQD: 3,
  LYD: 3,
  // quatro casas
  CLF: 4,
});

/** Casas decimais padrao para moedas fora da tabela de excecoes. */
export const DEFAULT_DECIMALS = 2;

/**
 * Casas adicionais de folga para uma TAXA (preco unitario) em relacao ao valor.
 *
 * Um preco unitario nao e um valor monetario, e sim uma razao. Precisa de mais
 * precisao para que `preco * quantidade` reconcilie com um total arredondado
 * quando a quantidade e fracionaria - o caso de produto vendido por peso ou
 * volume. Quatro casas cobrem quantidades ate 10^4.
 */
export const RATE_EXTRA_DECIMALS = 4;

/**
 * Casas de uma taxa de cambio.
 *
 * Uma taxa de cambio e a razao entre duas moedas e nao pertence a nenhuma
 * delas, entao a precisao de uma moeda nao a descreve. Moedas cuja unidade e
 * uma fracao pequena de outra precisam de muitas casas. Doze mantem varios
 * digitos significativos mesmo nos piores casos.
 */
export const EXCHANGE_RATE_DECIMALS = 12;

/** Casas decimais da moeda. Codigo desconhecido cai no padrao de 2. */
export function currencyDecimals(currency: string): number {
  return CURRENCY_DECIMALS[currency.toUpperCase()] ?? DEFAULT_DECIMALS;
}

/** Teto de casas para um preco unitario nesta moeda. */
export function rateDecimals(currency: string): number {
  return currencyDecimals(currency) + RATE_EXTRA_DECIMALS;
}
