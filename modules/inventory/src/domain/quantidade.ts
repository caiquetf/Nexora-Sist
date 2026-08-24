/**
 * Quantidade de estoque, em texto e com aritmetica inteira.
 *
 * Em `string` e nao em `number` pelo mesmo motivo do dinheiro: `number` em
 * JavaScript e ponto flutuante binario, e `0.1 + 0.2` nao e `0.3`. Num estoque
 * essa diferenca vira contagem que nao fecha por um milesimo, e alguem passa um
 * dia procurando de onde veio.
 */

const FORMATO = /^-?\d+(\.\d+)?$/;

export function ehQuantidadeValida(valor: string): boolean {
  return FORMATO.test(valor.trim());
}

/** Quantas casas decimais o texto usa, ignorando zeros a direita. */
export function casasUsadas(valor: string): number {
  const decimais = valor.trim().split(".")[1] ?? "";
  return decimais.replace(/0+$/, "").length;
}

/**
 * A quantidade cabe na unidade do produto?
 *
 * Peca vendida em "UN" nao tem meia peca. Sem esta regra, 0,5 peca entra numa
 * importacao e a contagem nunca mais fecha - e ninguem descobre de onde veio.
 */
export function cabeNaUnidade(valor: string, casas: number): boolean {
  return ehQuantidadeValida(valor) && casasUsadas(valor) <= casas;
}

interface Decimal {
  readonly sinal: bigint;
  readonly digitos: bigint;
  readonly escala: number;
}

function partes(valor: string): Decimal {
  const limpo = valor.trim();
  const negativo = limpo.startsWith("-");
  const semSinal = negativo ? limpo.slice(1) : limpo;
  const [inteira = "0", decimal = ""] = semSinal.split(".");
  return {
    sinal: negativo ? -1n : 1n,
    digitos: BigInt(`${inteira}${decimal}` || "0"),
    escala: decimal.length,
  };
}

function montar(digitos: bigint, escala: number): string {
  const negativo = digitos < 0n;
  const texto = (negativo ? -digitos : digitos).toString().padStart(escala + 1, "0");
  const inteira = texto.slice(0, texto.length - escala) || "0";
  const decimal = escala > 0 ? texto.slice(texto.length - escala) : "";
  const semZeros = decimal.replace(/0+$/, "");
  return `${negativo ? "-" : ""}${inteira}${semZeros ? `.${semZeros}` : ""}`;
}

/** Soma dois decimais em texto, sem passar por ponto flutuante. */
export function somar(a: string, b: string): string {
  const x = partes(a);
  const y = partes(b);
  const escala = Math.max(x.escala, y.escala);
  const normalizar = (d: Decimal): bigint => d.sinal * d.digitos * 10n ** BigInt(escala - d.escala);
  return montar(normalizar(x) + normalizar(y), escala);
}

/** `a - b`. */
export function subtrair(a: string, b: string): string {
  return somar(a, b.trim().startsWith("-") ? b.trim().slice(1) : `-${b.trim()}`);
}

/** Compara dois decimais em texto: `-1`, `0` ou `1`. */
export function comparar(a: string, b: string): -1 | 0 | 1 {
  const diferenca = subtrair(a, b);
  if (/^-/.test(diferenca)) return -1;
  return /^0(\.0*)?$/.test(diferenca) ? 0 : 1;
}

/** Os dois valores sao o MESMO numero, escritos de formas diferentes? */
export function saoIguais(a: string, b: string): boolean {
  return comparar(a, b) === 0;
}
