/**
 * A folha de etiquetas da loja, com as medidas que ela passou: 216 x 280 mm,
 * margem de 7 mm dos lados e 13 mm em cima, etiqueta de 38 x 21 mm, 5 colunas
 * de 12, 3 mm entre colunas e nenhum entre linhas. Conferido: 7 + 5x38 + 4x3 +
 * 7 = 216, e 13 + 12x21 = 265 cabe nos 280.
 *
 * Uma constante so, e nao espalhado pelo CSS: a folha de outro fornecedor e
 * outra linha aqui.
 */
export const FOLHA = {
  larguraMm: 216,
  alturaMm: 280,
  margemEsquerdaMm: 7,
  margemTopoMm: 13,
  etiquetaLarguraMm: 38,
  etiquetaAlturaMm: 21,
  colunas: 5,
  linhas: 12,
  vaoEntreColunasMm: 3,
  vaoEntreLinhasMm: 0,
} as const;

export const POR_FOLHA = FOLHA.colunas * FOLHA.linhas;

/** Dez folhas: mais do que isso e engano de digitacao, nao pedido. */
export const MAXIMO_DE_ETIQUETAS = POR_FOLHA * 10;

export interface Posicao {
  readonly folha: number;
  readonly esquerdaMm: number;
  readonly topoMm: number;
}

/**
 * Onde cai cada etiqueta, comecando na posicao `inicio` (1 a 60) da primeira
 * folha - a folha ja usada pela metade volta para a impressora e o resto dela
 * nao se perde. A ordem e a de leitura: linha a linha, da esquerda para a
 * direita.
 *
 * `Number.isInteger`, e nao comparacao: `NaN < 1` e falso, e uma quantidade
 * invalida atravessaria a conferencia e viraria uma folha vazia ou um laco
 * (CLAUDE.md).
 */
export function posicoes(quantidade: number, inicio: number): readonly Posicao[] {
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAXIMO_DE_ETIQUETAS) {
    throw new RangeError(`quantidade de etiquetas invalida: ${quantidade}`);
  }
  if (!Number.isInteger(inicio) || inicio < 1 || inicio > POR_FOLHA) {
    throw new RangeError(`posicao inicial invalida: ${inicio}`);
  }
  const lista: Posicao[] = [];
  for (let i = 0; i < quantidade; i += 1) {
    const indice = inicio - 1 + i;
    const naFolha = indice % POR_FOLHA;
    const linha = Math.floor(naFolha / FOLHA.colunas);
    const coluna = naFolha % FOLHA.colunas;
    lista.push({
      folha: Math.floor(indice / POR_FOLHA),
      esquerdaMm:
        FOLHA.margemEsquerdaMm + coluna * (FOLHA.etiquetaLarguraMm + FOLHA.vaoEntreColunasMm),
      topoMm: FOLHA.margemTopoMm + linha * (FOLHA.etiquetaAlturaMm + FOLHA.vaoEntreLinhasMm),
    });
  }
  return lista;
}

/**
 * Tamanho da letra para o texto caber numa linha da etiqueta, sem cortar.
 *
 * A etiqueta de roupa de hoje sai com o nome cortado na impressao. Aqui a
 * letra diminui ate caber, com piso legivel: abaixo de 5 pt ninguem le, e o
 * campo "Nome na etiqueta" (30 letras) existe para nao chegar la.
 */
export function letraQueCabe(texto: string, larguraMm: number, maximoPt: number): number {
  // Arial em caixa alta: cada letra ocupa, em media, ~0,62 do tamanho da fonte.
  const larguraPt = larguraMm * 2.835;
  const cabe = larguraPt / (Math.max(texto.length, 1) * 0.62);
  return Math.max(5, Math.min(maximoPt, Math.floor(cabe * 10) / 10));
}
