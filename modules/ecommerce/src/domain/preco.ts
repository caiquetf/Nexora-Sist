/**
 * O preco que a loja anuncia, e o preco pelo qual ela vende.
 *
 * Sao dois numeros diferentes em dois momentos diferentes, e confundi-los e o
 * defeito de e-commerce que mais aparece em reclamacao de consumidor: o site
 * mostrava R$ 89, o pedido saiu R$ 109, e a empresa nao consegue explicar
 * porque nem ela sabe qual dos dois estava certo.
 *
 * A regra aqui e a mesma do resto do sistema (`sales/schema`): o documento
 * CONGELA o preco do momento. O anuncio pode mudar de preco a cada hora; o
 * pedido ja recebido carrega o preco com que foi feito, para sempre.
 */

import { multiplicarDecimais, paraInteiro, paraTexto, somarDecimais } from "@nexora/core";

/**
 * De onde sai o preco do anuncio, em ordem.
 *
 * Ordem fixa e curta de proposito. Cada nivel a mais e uma pergunta a mais para
 * responder quando o preco sair errado - e "por que este produto esta R$ 89 no
 * site?" precisa ter resposta em um passo.
 *
 *   1. o preco do ANUNCIO, se a publicacao definiu um
 *   2. o preco de tabela do produto, do cadastro
 *
 * Nao ha terceiro nivel. Uma lista de precos por canal parece obvia e nao
 * entrou: ela reabre a mesma pergunta com duas respostas possiveis, e o
 * override por anuncio ja resolve o caso real - "neste marketplace este item
 * sai mais caro porque a comissao come a margem".
 */
export function precoDoAnuncio(
  precoDaPublicacao: string | null,
  precoDeTabela: string | null,
): string | null {
  if (precoDaPublicacao !== null && precoDaPublicacao !== "") return precoDaPublicacao;
  return precoDeTabela;
}

/**
 * Um produto sem preco NAO e publicavel.
 *
 * Parece obvio e nao e: o cadastro permite produto sem preco de venda de
 * proposito - insumo, item de uso interno, brinde. Publicar um deles com preco
 * nulo faria a vitrine mostrar "R$ 0,00", e alguem compraria. Recusar na
 * publicacao e a unica hora em que da para avisar a pessoa certa.
 */
export function publicavel(preco: string | null): boolean {
  if (preco === null || preco === "") return false;
  return paraInteiro(preco) > 0n;
}

export interface LinhaDoPedido {
  readonly quantity: string;
  /** O preco com que o cliente comprou, congelado. */
  readonly unitPrice: string;
  readonly discount: string;
}

/**
 * O total do pedido recebido, conferido contra o que o canal afirmou.
 *
 * O canal manda o total dele. Nao confiamos, e tambem nao ignoramos: recalcular
 * e comparar e o que pega o pedido adulterado a caminho e o marketplace que
 * mudou a regra de frete sem avisar. Ignorar o total do canal deixaria o pedido
 * entrar com o nosso numero e o cliente cobrado por outro.
 *
 * A divergencia NAO derruba o pedido. Ela o marca para conferencia humana:
 * derrubar faria a loja recusar venda boa por um centavo de arredondamento do
 * marketplace, e um pedido perdido custa mais que um minuto de conferencia.
 */
export function totalDosItens(itens: readonly LinhaDoPedido[]): string {
  return somarDecimais(
    itens.map((i) => {
      const bruto = multiplicarDecimais(i.quantity, i.unitPrice);
      return paraTexto(paraInteiro(bruto) - paraInteiro(i.discount || "0"));
    }),
  );
}

export function totalDoPedido(
  itens: readonly LinhaDoPedido[],
  frete: string,
  desconto: string,
): string {
  const soma =
    paraInteiro(totalDosItens(itens)) + paraInteiro(frete || "0") - paraInteiro(desconto || "0");
  return paraTexto(soma);
}

/**
 * O total que a gente calculou bate com o que o canal disse?
 *
 * Comparacao exata, em inteiro. Uma tolerancia "de um centavo" foi considerada
 * e recusada: tolerancia e onde o erro real se esconde, porque quem adultera um
 * pedido nao precisa de mais que a tolerancia para faze-lo. Se o canal
 * arredonda diferente de nos, isso e uma diferenca de regra que alguem precisa
 * ver uma vez - e nao todo dia, em silencio.
 */
export function confereComOCanal(calculado: string, informadoPeloCanal: string | null): boolean {
  if (informadoPeloCanal === null || informadoPeloCanal === "") return true;
  return paraInteiro(calculado) === paraInteiro(informadoPeloCanal);
}
