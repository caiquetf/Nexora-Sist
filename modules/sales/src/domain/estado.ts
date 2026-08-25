/**
 * O ciclo de vida de uma venda, e o que cada passo significa.
 *
 * Orcamento, pedido e venda sao o MESMO documento em momentos diferentes da
 * conversa com o cliente. O que muda e o efeito:
 *
 *   quote      nao promete nada. E uma proposta, e some sem consequencia.
 *   confirmed  o cliente aceitou: a mercadoria fica RESERVADA para ele.
 *   fulfilled  saiu: o estoque foi baixado, e a comissao existe.
 *   cancelled  desistiu antes de sair. Libera a reserva, nao mexe no estoque.
 *   returned   voltou depois de sair. Estorna a baixa, e nao apaga a venda.
 *
 * `cancelled` e `returned` sao estados diferentes de proposito: os dois
 * terminam o documento, mas so um deles mexeu no estoque - e confundir os dois
 * faria o estorno acontecer duas vezes ou nenhuma.
 */
export const ESTADOS_DA_VENDA = [
  "quote",
  "confirmed",
  "fulfilled",
  "cancelled",
  "returned",
] as const;

export type EstadoDaVenda = (typeof ESTADOS_DA_VENDA)[number];

/**
 * Para onde cada estado pode ir.
 *
 * Tabela explicita, e nao uma sequencia de `if`: uma transicao que ninguem
 * previu - "devolver um orcamento", "confirmar uma venda cancelada" - precisa
 * ser RECUSADA, e nao cair no caso mais proximo. Com a tabela, o estado novo
 * que alguem acrescentar sem pensar nas transicoes nao vai a lugar nenhum, que
 * e o desfecho seguro.
 */
const TRANSICOES: Readonly<Record<EstadoDaVenda, readonly EstadoDaVenda[]>> = Object.freeze({
  quote: ["confirmed", "cancelled"],
  confirmed: ["fulfilled", "cancelled"],
  // Vendida e entregue: so volta por devolucao.
  fulfilled: ["returned"],
  // Os dois sao finais. Reabrir um documento fechado apagaria a razao de ele
  // ter sido fechado, e e por isso que se emite um documento NOVO.
  cancelled: [],
  returned: [],
});

export function podeIrPara(atual: EstadoDaVenda, destino: EstadoDaVenda): boolean {
  return TRANSICOES[atual].includes(destino);
}

export function destinosDe(atual: EstadoDaVenda): readonly EstadoDaVenda[] {
  return TRANSICOES[atual];
}

/** O documento ainda pode ser editado? So enquanto e proposta. */
export function aceitaEdicao(estado: EstadoDaVenda): boolean {
  return estado === "quote";
}

/** A mercadoria esta reservada para este cliente? */
export function reservaEstoque(estado: EstadoDaVenda): boolean {
  return estado === "confirmed";
}

/**
 * Os estados que reservam, como LISTA - para a consulta filtrar no banco.
 *
 * Derivada de `reservaEstoque`, e nao escrita a mao: uma segunda lista com os
 * mesmos nomes divergiria da funcao no dia em que um estado novo aparecesse, e
 * a divergencia apareceria como reserva faltando, sem erro nenhum.
 */
export const ESTADOS_QUE_RESERVAM: readonly EstadoDaVenda[] = Object.freeze(
  ESTADOS_DA_VENDA.filter(reservaEstoque),
);

/** O estoque ja saiu? */
export function baixouEstoque(estado: EstadoDaVenda): boolean {
  return estado === "fulfilled";
}

/** Terminou - de um jeito ou de outro. */
export function ehFinal(estado: EstadoDaVenda): boolean {
  return TRANSICOES[estado].length === 0;
}
