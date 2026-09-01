/**
 * Quanto a loja pode ANUNCIAR - que nunca e o saldo do deposito.
 *
 * A loja vende para quem nao esta na sala. Ninguem confere a prateleira antes
 * de clicar, e duas pessoas clicam ao mesmo tempo. Anunciar o saldo cru vende a
 * mesma peca duas vezes, e o erro so aparece na separacao - com dois pedidos
 * pagos e uma peca no galpao.
 *
 * O que sobra para anunciar e o saldo menos tudo o que ja esta prometido a
 * alguem, e "prometido" tem tres formas diferentes que precisam ser somadas.
 * Esquecer qualquer uma delas reabre a venda dupla por um caminho diferente.
 */

import { paraInteiro, paraTexto } from "@nexora/core";

/**
 * As tres promessas, e por que a terceira e a que se esquece.
 *
 * `reservadoEmVendas` sao pedidos de venda confirmados e ainda nao separados: a
 * mercadoria esta no deposito e ja tem dono. O modulo de Vendas ja sabia
 * calcular isso, e a loja NAO recalcula - pergunta.
 *
 * `pendenteNaLoja` sao pedidos que a loja recebeu e que ainda nao viraram
 * venda. E o termo que some das implementacoes ingenuas, porque ele existe
 * apenas dentro de uma janela: entre o cliente comprar no site e alguem aqui
 * aceitar o pedido. Nessa janela o item nao aparece em Vendas - a venda nao
 * existe ainda -, entao `reservadoEmVendas` nao o cobre. Uma loja movimentada
 * vive dentro dessa janela, e e exatamente ali que a venda dupla acontece.
 *
 * `reservaDeSeguranca` e a ultima unidade que a empresa escolhe nao vender. Nao
 * e pessimismo: o saldo do sistema erra por quebra, furto e contagem, e o erro
 * quase sempre e para menos. Num marketplace, cancelar por falta custa
 * reputacao e as vezes dinheiro - vender a ultima peca e a aposta com o pior
 * retorno da loja inteira.
 */
export interface Promessas {
  /** O que o deposito do canal diz ter. */
  readonly saldo: string;
  /** Pedidos de venda confirmados, ainda nao separados. Vem do modulo Vendas. */
  readonly reservadoEmVendas: string;
  /** Pedidos da loja recebidos e ainda nao aceitos. */
  readonly pendenteNaLoja: string;
  /** Quanto o anuncio guarda e nunca vende. */
  readonly reservaDeSeguranca: string;
}

/**
 * O que pode ser anunciado, em quantidade.
 *
 * Nunca negativo: um saldo negativo e um fato do estoque - o galpao entregou
 * mais do que tinha registrado -, mas anunciar "-3" nao significa nada para
 * quem esta comprando, e um numero negativo atravessando uma comparacao de
 * "tem estoque?" escrita as pressas vira `true` com facilidade assustadora.
 * Aqui ele vira zero, que e a unica resposta verdadeira: nao ha o que vender.
 */
export function disponivelParaVenda(p: Promessas): string {
  const bruto =
    paraInteiro(p.saldo) -
    paraInteiro(p.reservadoEmVendas) -
    paraInteiro(p.pendenteNaLoja) -
    paraInteiro(p.reservaDeSeguranca);
  return paraTexto(bruto > 0n ? bruto : 0n);
}

/**
 * Da para atender esta quantidade?
 *
 * Comparacao em inteiro, e nao em `number`. `"0.3" > "0.29"` como texto ja e
 * falso - a comparacao lexicografica de strings nao e a numerica -, e passar
 * pelo ponto flutuante traz o problema oposto, onde 0.1 + 0.2 nao e 0.3. As
 * duas formas erram em silencio; a segunda erra raramente, que e pior.
 */
export function atende(p: Promessas, quantidade: string): boolean {
  const pedido = paraInteiro(quantidade);
  if (pedido <= 0n) return false;
  return paraInteiro(disponivelParaVenda(p)) >= pedido;
}

/**
 * O que a VITRINE mostra - que nao e o mesmo numero.
 *
 * Publicar a quantidade exata entrega ao concorrente o giro do produto: ele
 * consulta hoje, consulta amanha, e sabe quanto voce vendeu. E para o cliente o
 * numero exato nao muda decisao nenhuma acima de um punhado de unidades -
 * "temos" e "acabou" e o que ele precisa saber.
 *
 * Abaixo do limiar o numero volta, porque ai ele muda comportamento de verdade:
 * "resta 1" e informacao util e honesta. Acima, vira `null`, e a tela mostra
 * apenas que ha estoque.
 */
export const LIMIAR_DA_VITRINE = 5;

export function faixaDaVitrine(
  disponivel: string,
  limiar = LIMIAR_DA_VITRINE,
): { readonly temEstoque: boolean; readonly restam: number | null } {
  const quantidade = paraInteiro(disponivel);
  if (quantidade <= 0n) return { temEstoque: false, restam: 0 };

  // Unidades INTEIRAS: `paraInteiro("1")` e o fator da escala do banco, e
  // dividir por ele desce da escala interna para a unidade de verdade.
  const inteiras = Number(quantidade / paraInteiro("1"));

  // `inteiras === 0` com quantidade positiva e o produto fracionado - meio
  // quilo, tres metros. Dizer "resta 0" seria mentira, e dizer "resta 1"
  // tambem: o certo e informar que ha estoque sem afirmar quanto.
  if (inteiras > 0 && inteiras <= limiar) return { temEstoque: true, restam: inteiras };
  return { temEstoque: true, restam: null };
}
