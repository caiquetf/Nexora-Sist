/**
 * As contas da ficha de precos: custo a partir da compra, e markup nos dois
 * sentidos - digitado o markup, sai o preco; digitado o preco, sai o markup.
 *
 * Em inteiros (BigInt, em milionesimos), e nao em `number`: 59 x 1,1 em ponto
 * flutuante da 64,900000000000006, e a ficha mostraria um preco que o banco
 * grava diferente. As contas aqui sao so a SUGESTAO da tela - o custo que vale
 * e o que o gatilho calcula no banco (registry:0010), com a mesma regra.
 */

const ESCALA = 1_000_000n;

/** "59.00" em milionesimos, ou null se o texto nao for um decimal com ponto. */
export function paraMicros(valor: string): bigint | null {
  const v = valor.trim();
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(v);
  if (!m) return null;
  const fracao = (m[2] ?? "").padEnd(6, "0");
  return BigInt(m[1]!) * ESCALA + BigInt(fracao);
}

/** Divide arredondando metade para cima (os valores aqui nunca sao negativos). */
function dividir(a: bigint, b: bigint): bigint {
  return (a * 2n + b) / (b * 2n);
}

function comCasas(micros: bigint, casas: number): string {
  const passo = 10n ** BigInt(6 - casas);
  const arredondado = dividir(micros, passo);
  const inteiro = arredondado / 10n ** BigInt(casas);
  const fracao = (arredondado % 10n ** BigInt(casas)).toString().padStart(casas, "0");
  return casas === 0 ? inteiro.toString() : `${inteiro}.${fracao}`;
}

/** Custo = compra x (1 + custo financeiro %). Vazio quando nao ha compra. */
export function custoDaCompra(compra: string, percentual: string): string {
  const c = paraMicros(compra);
  if (c === null) return "";
  const p = percentual.trim() === "" ? 0n : paraMicros(percentual);
  if (p === null) return "";
  return comCasas(c + dividir(c * p, 100n * ESCALA), 2);
}

/** Markup em % = (venda / custo - 1) x 100, com duas casas. Vazio sem custo. */
export function markupDe(custo: string, venda: string): string {
  const c = paraMicros(custo);
  const v = paraMicros(venda);
  if (c === null || v === null || c === 0n) return "";
  // Em centesimos de ponto percentual. Venda abaixo do custo da markup
  // negativo, e a ficha mostra: vender no prejuizo e informacao, nao erro.
  const centesimos = v >= c ? dividir((v - c) * 10_000n, c) : -dividir((c - v) * 10_000n, c);
  const sinal = centesimos < 0n ? "-" : "";
  const abs = centesimos < 0n ? -centesimos : centesimos;
  return `${sinal}${abs / 100n}.${(abs % 100n).toString().padStart(2, "0")}`;
}

/** Preco de venda = custo x (1 + markup %), em centavos. Vazio sem custo. */
export function vendaPeloMarkup(custo: string, markup: string): string {
  const c = paraMicros(custo);
  const m = paraMicros(markup);
  if (c === null || m === null) return "";
  return comCasas(c + dividir(c * m, 100n * ESCALA), 2);
}
