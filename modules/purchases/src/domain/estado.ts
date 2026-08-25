/**
 * O ciclo de vida de uma compra, e o que cada passo significa.
 *
 * Cotacao, pedido e recebimento sao o MESMO documento em momentos diferentes da
 * conversa com o fornecedor. O que muda e o efeito:
 *
 *   quote               nao compromete nada. E uma cotacao, e some sem consequencia.
 *   ordered             o pedido foi emitido: existe compromisso, e nada entrou ainda.
 *   partially_received  parte da mercadoria chegou. O estoque ja tem o que veio.
 *   received            chegou tudo o que foi pedido.
 *   cancelled           cancelado. O que ja tinha entrado CONTINUA no estoque.
 *
 * A diferenca em relacao a Vendas nao e cosmetica: a venda sai de uma vez, e a
 * compra chega em remessas. Por isso existem dois estados de recebimento, e por
 * isso eles NAO sao pedidos por ninguem - ver `EstadoDeRecebimento` abaixo.
 */
export const ESTADOS_DA_COMPRA = [
  "quote",
  "ordered",
  "partially_received",
  "received",
  "cancelled",
] as const;

export type EstadoDaCompra = (typeof ESTADOS_DA_COMPRA)[number];

/**
 * Os estados que a CHEGADA DA MERCADORIA produz, e nao uma pessoa.
 *
 * Ninguem clica em "receber parcialmente": registra-se um recebimento, e o
 * estado passa a ser consequencia aritmetica de quanto ja entrou contra quanto
 * foi pedido. Quem mantem essa conta e o gatilho do banco (migration 0001), e
 * nao a aplicacao - um segundo caminho de escrita que esquecesse de atualizar
 * o status faria o documento dizer "recebido" com metade da mercadoria fora,
 * e ninguem saberia qual dos dois numeros esta certo (CLAUDE.md, defeito 4).
 */
export const ESTADOS_DE_RECEBIMENTO: readonly EstadoDaCompra[] = Object.freeze([
  "partially_received",
  "received",
]);

export function ehEstadoDeRecebimento(estado: EstadoDaCompra): boolean {
  return ESTADOS_DE_RECEBIMENTO.includes(estado);
}

/**
 * Para onde cada estado pode ir.
 *
 * Tabela explicita, e nao uma sequencia de `if`: uma transicao que ninguem
 * previu - "cotar de novo uma compra recebida", "pedir uma compra cancelada" -
 * precisa ser RECUSADA, e nao cair no caso mais proximo. Com a tabela, o estado
 * novo que alguem acrescentar sem pensar nas transicoes nao vai a lugar nenhum,
 * que e o desfecho seguro.
 */
const TRANSICOES: Readonly<Record<EstadoDaCompra, readonly EstadoDaCompra[]>> = Object.freeze({
  quote: ["ordered", "cancelled"],
  ordered: ["partially_received", "received", "cancelled"],
  // Cancelar aqui e cancelar o SALDO: o que ja entrou nao volta por
  // cancelamento - volta por devolucao ao fornecedor, que e outro ato.
  partially_received: ["received", "cancelled"],
  // Os dois sao finais. Reabrir um documento fechado apagaria a razao de ele
  // ter sido fechado, e e por isso que se emite um documento NOVO.
  received: [],
  cancelled: [],
});

export function podeIrPara(atual: EstadoDaCompra, destino: EstadoDaCompra): boolean {
  return TRANSICOES[atual].includes(destino);
}

export function destinosDe(atual: EstadoDaCompra): readonly EstadoDaCompra[] {
  return TRANSICOES[atual];
}

/**
 * Os destinos que uma PESSOA pode pedir pela API.
 *
 * Derivado de `destinosDe` menos os estados de recebimento, e nao escrito a
 * mao: uma segunda lista com os mesmos nomes divergiria da tabela no dia em que
 * um estado novo aparecesse, e a divergencia apareceria como um botao que a API
 * recusa - ou, pior, como uma transicao aceita que deveria vir do gatilho.
 */
export function destinosManuais(atual: EstadoDaCompra): readonly EstadoDaCompra[] {
  return destinosDe(atual).filter((destino) => !ehEstadoDeRecebimento(destino));
}

/** O documento ainda pode ser editado? So enquanto e cotacao. */
export function aceitaEdicao(estado: EstadoDaCompra): boolean {
  return estado === "quote";
}

/**
 * O documento aceita RECEBIMENTO?
 *
 * Cotacao nao: nao ha compromisso, e receber mercadoria de um pedido que nunca
 * foi feito e quase sempre o documento errado escolhido numa lista. Cancelado e
 * recebido tambem nao - os dois estao encerrados.
 */
export function aceitaRecebimento(estado: EstadoDaCompra): boolean {
  return estado === "ordered" || estado === "partially_received";
}

/**
 * Os estados que aceitam recebimento, como LISTA - para a consulta filtrar no
 * banco. Derivada da funcao, pelo mesmo motivo de `destinosManuais`.
 */
export const ESTADOS_QUE_RECEBEM: readonly EstadoDaCompra[] = Object.freeze(
  ESTADOS_DA_COMPRA.filter(aceitaRecebimento),
);

/**
 * Ha compromisso com o fornecedor - mercadoria a caminho?
 *
 * Serve para o Estoque responder "o que esta por chegar", que e a pergunta que
 * o comprador faz antes de pedir de novo.
 */
export function temPedidoEmAberto(estado: EstadoDaCompra): boolean {
  return aceitaRecebimento(estado);
}

/** Terminou - de um jeito ou de outro. */
export function ehFinal(estado: EstadoDaCompra): boolean {
  return TRANSICOES[estado].length === 0;
}
