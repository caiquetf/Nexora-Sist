/**
 * EAN-13 em barras, para a etiqueta de prateleira.
 *
 * Escrito aqui, e nao por uma biblioteca: a codificacao inteira sao tres
 * tabelas de dez linhas da norma GS1, e uma dependencia para isso passaria pela
 * conferencia de licenca e pelo instalador da loja sem trazer nada que estas
 * linhas nao facam.
 *
 * Devolve 95 modulos ("1" = barra, "0" = espaco): guarda, seis digitos da
 * esquerda, guarda central, seis da direita, guarda. O primeiro digito nao vira
 * barra - ele escolhe a paridade (L ou G) dos seis da esquerda.
 */

const L = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
const G = [
  "0100111",
  "0110011",
  "0011011",
  "0100001",
  "0011101",
  "0111001",
  "0000101",
  "0010001",
  "0001001",
  "0010111",
];
const R = [
  "1110010",
  "1100110",
  "1101100",
  "1000010",
  "1011100",
  "1001110",
  "1010000",
  "1000100",
  "1001000",
  "1110100",
];
const PARIDADE = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];

function verificador(doze: string): number {
  let soma = 0;
  for (let i = 0; i < 12; i += 1) soma += Number(doze[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (soma % 10)) % 10;
}

/**
 * O codigo como EAN-13, ou null se nao der para imprimir como um.
 *
 * UPC-A (12 digitos) e um EAN-13 com zero na frente: a etiqueta sai igual a
 * de fabrica. Verificador errado e recusado - imprimir barras que o leitor nao
 * aceita e pior do que nao imprimir: a etiqueta parece boa e trava o caixa.
 */
export function paraEan13(codigo: string | null | undefined): string | null {
  const limpo = (codigo ?? "").replace(/\D/g, "");
  const treze = limpo.length === 12 ? `0${limpo}` : limpo;
  if (!/^\d{13}$/.test(treze)) return null;
  if (verificador(treze.slice(0, 12)) !== Number(treze[12])) return null;
  return treze;
}

export function modulosEan13(codigo: string): string {
  const treze = paraEan13(codigo);
  if (!treze) throw new RangeError(`codigo nao e um EAN-13 valido: ${codigo}`);
  const paridade = PARIDADE[Number(treze[0])]!;
  let barras = "101";
  for (let i = 1; i <= 6; i += 1) {
    const d = Number(treze[i]);
    barras += paridade[i - 1] === "L" ? L[d] : G[d];
  }
  barras += "01010";
  for (let i = 7; i <= 12; i += 1) barras += R[Number(treze[i])];
  return `${barras}101`;
}
