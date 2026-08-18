import { Decimal } from "decimal.js";
import { EXCHANGE_RATE_DECIMALS, currencyDecimals, rateDecimals } from "./currency.js";

/**
 * Aritmetica monetaria do NEXORA.
 *
 * Regra unica e inegociavel: dinheiro nunca passa por `number`. Toda operacao
 * acontece em decimal exato, e o valor persiste no banco em coluna `NUMERIC`
 * (ARCHITECTURE.md 5.2), nunca em ponto flutuante.
 *
 * `0.1 + 0.2 !== 0.3` em IEEE 754. Num ERP isso vira um balancete que nao fecha,
 * e a divergencia so aparece depois de milhares de lancamentos - quando achar a
 * origem ja custa muito mais do que ter feito certo.
 */
export type MoneyInput = string | number | Decimal;

/** Modo de arredondamento: meio para cima, a convencao contabil usual. */
const HALF_UP = Decimal.ROUND_HALF_UP;

/**
 * Converte qualquer entrada para decimal exato.
 *
 * Um `number` e convertido via `String(v)` de proposito: `new Decimal(38.6)`
 * carrega o erro de representacao do binario, enquanto `new Decimal("38.6")` e
 * exato. Entrada `number` e aceita por conveniencia na borda HTTP, mas todo
 * calculo interno deve partir de string.
 */
export function toDecimal(v: MoneyInput): Decimal {
  if (v instanceof Decimal) return v;
  const d = typeof v === "number" ? new Decimal(String(v)) : new Decimal(v);
  if (!d.isFinite()) throw new RangeError(`Valor monetario invalido: ${String(v)}`);
  return d;
}

/**
 * Arredonda um VALOR para as casas da moeda.
 *
 * Esta e a unica funcao autorizada a arredondar valor monetario. Chame-a em
 * cada fronteira de calculo, antes de persistir ou de exibir.
 */
export function roundMoney(v: MoneyInput, currency: string): Decimal {
  return toDecimal(v).toDecimalPlaces(currencyDecimals(currency), HALF_UP);
}

/**
 * Arredonda uma TAXA (preco unitario) para o teto de casas da moeda.
 *
 * Use para preco unitario digitado ou derivado. Valores - total de linha,
 * imposto, lancamento contabil - usam `roundMoney`.
 */
export function roundRate(v: MoneyInput, currency: string): Decimal {
  return toDecimal(v).toDecimalPlaces(rateDecimals(currency), HALF_UP);
}

/** Arredonda uma taxa de cambio. */
export function roundExchangeRate(v: MoneyInput): Decimal {
  return toDecimal(v).toDecimalPlaces(EXCHANGE_RATE_DECIMALS, HALF_UP);
}

/**
 * Valida e arredonda uma taxa de cambio vinda de fora.
 *
 * Uma taxa multiplica todo valor que converte, entao zero e negativo nao sao
 * casos de borda: sao respostas erradas. Taxa zero lanca um valor estrangeiro
 * como se ja estivesse na moeda dos livros; taxa negativa lanca o espelho do
 * documento. Ambas passam despercebidas ate a conciliacao.
 */
export function checkedExchangeRate(v: MoneyInput): Decimal {
  const rate = toDecimal(v);
  if (rate.lessThanOrEqualTo(0)) {
    throw new RangeError(`Taxa de cambio deve ser maior que zero, recebido: ${rate.toString()}`);
  }
  return roundExchangeRate(rate);
}

/**
 * VALOR pronto para persistir em coluna `NUMERIC`, na escala da moeda.
 *
 * Retorna string, nao number, porque o driver do PostgreSQL preserva a precisao
 * de `NUMERIC` como texto. Converter para `number` aqui jogaria fora exatamente
 * a exatidao que este modulo existe para manter.
 *
 * A escala e sempre a da moeda, com os zeros a direita preservados: "1234.50",
 * nunca "1234.5". Isso mantem o valor persistido identico ao exibido, torna a
 * comparacao textual de dois valores estavel, e faz o round-trip com uma coluna
 * `NUMERIC(18,2)` devolver exatamente o que foi gravado.
 */
export function toStoredAmount(v: MoneyInput, currency: string): string {
  return roundMoney(v, currency).toFixed(currencyDecimals(currency));
}

/**
 * TAXA ou quantidade pronta para persistir.
 *
 * Diferente de `toStoredAmount`, usa a representacao natural: uma taxa de 1,5
 * e 1,5, e completa-la ate o teto de casas ("1.500000") sugeriria uma precisao
 * que a entrada nao tinha.
 */
export function toStoredRate(v: Decimal): string {
  return v.toFixed();
}

/** Converte um valor para a moeda dos livros usando uma taxa, ja arredondado. */
export function toBaseCurrency(
  amount: MoneyInput,
  rate: MoneyInput,
  baseCurrency: string,
): Decimal {
  return roundMoney(toDecimal(amount).times(toDecimal(rate)), baseCurrency);
}

/** Menor unidade da moeda (centavos), para processadores de pagamento. */
export function toMinorUnits(v: MoneyInput, currency: string): bigint {
  const dp = currencyDecimals(currency);
  const scaled = roundMoney(v, currency).times(new Decimal(10).pow(dp));
  return BigInt(scaled.toFixed(0));
}

/** Soma exata de uma lista de valores, arredondada ao final. */
export function sumMoney(values: readonly MoneyInput[], currency: string): Decimal {
  const total = values.reduce<Decimal>((acc, v) => acc.plus(toDecimal(v)), new Decimal(0));
  return roundMoney(total, currency);
}

/**
 * Preco unitario derivado de um total desejado, com o MENOR numero de casas que
 * ainda reconcilia com esse total.
 *
 * Quando o usuario digita o total de uma linha em vez do preco unitario, a
 * divisao raramente e exata. Guardar o quociente cru enche o cadastro de precos
 * como 15,284974 quando 15,285 produz exatamente o mesmo total. Este algoritmo
 * procura da precisao da moeda ate o teto de taxa e devolve a primeira que
 * fecha - o preco mais limpo que ainda esta correto.
 *
 * Lanca para quantidade zero: nao existe preco unitario sem quantidade, e
 * devolver zero silenciosamente esconderia o erro do chamador.
 */
export function unitPriceFromTotal(
  total: MoneyInput,
  quantity: MoneyInput,
  currency: string,
): Decimal {
  const qty = toDecimal(quantity);
  if (qty.isZero()) {
    throw new RangeError("Nao e possivel derivar preco unitario com quantidade zero.");
  }
  const target = roundMoney(total, currency);
  const exact = toDecimal(total).dividedBy(qty);

  const from = currencyDecimals(currency);
  const to = rateDecimals(currency);
  for (let dp = from; dp <= to; dp++) {
    const candidate = exact.toDecimalPlaces(dp, HALF_UP);
    if (roundMoney(candidate.times(qty), currency).equals(target)) return candidate;
  }
  return exact.toDecimalPlaces(to, HALF_UP);
}

/**
 * Diferenca entre os dois lados de um lancamento contabil.
 *
 * Positiva quando o debito excede o credito. Um lancamento so pode ser
 * registrado quando isto e zero (ROADMAP.md, Fase 8).
 */
export function entryImbalance(
  debits: readonly MoneyInput[],
  credits: readonly MoneyInput[],
  currency: string,
): Decimal {
  return roundMoney(sumMoney(debits, currency).minus(sumMoney(credits, currency)), currency);
}
