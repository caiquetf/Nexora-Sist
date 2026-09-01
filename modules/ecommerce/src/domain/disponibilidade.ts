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
 * O MESMO calculo, sem o piso em zero - e por que os dois precisam existir.
 *
 * `disponivelParaVenda` prende em zero porque e o numero que vai para a
 * VITRINE, e "-3 unidades" nao significa nada para quem esta comprando. Mas o
 * piso apaga informacao, e ha um caminho que precisa dela: o ACEITE.
 *
 * No aceite, o pedido que esta sendo avaliado ja esta contado em
 * `pendenteNaLoja` - ele mesmo. Para saber se da para atende-lo, e preciso
 * devolver a quantidade dele a conta e comparar. Com o piso, essa devolucao
 * mente: saldo 1 e um pedido de 3 dao `max(0, -2) = 0`, e somar os 3 de volta
 * daria 3 - exatamente o que o pedido pede. A conferencia aprovaria uma venda
 * de 3 pecas com 1 no galpao, e o `if` pareceria certo lendo o codigo.
 *
 * Sem o piso, o mesmo caso da -2, somar 3 da 1, e 1 < 3 recusa como deve.
 */
export function saldoLivre(p: Promessas): string {
  return paraTexto(
    paraInteiro(p.saldo) -
      paraInteiro(p.reservadoEmVendas) -
      paraInteiro(p.pendenteNaLoja) -
      paraInteiro(p.reservaDeSeguranca),
  );
}

/**
 * O que esta de fato COMPROMETIDO, e o que apenas foi pedido.
 *
 * A distincao decide o aceite, e ela nao e obvia:
 *
 *   comprometido  venda ja criada (reserva de Vendas) e a reserva de seguranca.
 *                 Alguem daqui ja disse sim, ou a empresa decidiu nao vender.
 *   pedido        pedido da loja ainda em `recebido`. Ninguem disse sim ainda:
 *                 ele pode ser recusado por fraude, endereco ou falta.
 *
 * A vitrine desconta os dois, e esta certa: anunciar o que ja foi comprado
 * vende a mesma peca duas vezes. O ACEITE desconta apenas o comprometido, e
 * tambem esta certo - e o aceite que transforma pedido em compromisso.
 */
export function comprometido(p: Promessas): string {
  return paraTexto(
    paraInteiro(p.saldo) - paraInteiro(p.reservadoEmVendas) - paraInteiro(p.reservaDeSeguranca),
  );
}

/**
 * Da para atender ESTE pedido agora?
 *
 * `pendenteNaLoja` NAO entra nesta conta, e essa e a decisao inteira. Duas
 * razoes, e as duas apareceram em teste:
 *
 * 1. O proprio pedido avaliado esta dentro de `pendenteNaLoja`. Conta-lo faria
 *    todo pedido se recusar sozinho.
 * 2. Os OUTROS pedidos pendentes tambem estao la. Conta-los faria dois pedidos
 *    de 3 com 5 no galpao recusarem os dois - e a loja diria "sem estoque" com
 *    cinco pecas na prateleira e dois clientes esperando. Nenhum dos dois e
 *    compromisso ainda; quem aceitar primeiro leva, que e a regra honesta.
 *
 * O aceite e o que cria o compromisso: assim que ele vira venda, a reserva de
 * Vendas passa a contar, e o pedido seguinte encontra o estoque ja tomado.
 */
export function podeAtenderAgora(p: Promessas, quantidade: string): boolean {
  const pedido = paraInteiro(quantidade);
  if (pedido <= 0n) return false;
  return paraInteiro(comprometido(p)) >= pedido;
}

/** Quanto falta para atender. Zero quando cabe. Serve a frase de recusa. */
export function faltaPara(p: Promessas, quantidade: string): string {
  const falta = paraInteiro(quantidade) - paraInteiro(comprometido(p));
  return paraTexto(falta > 0n ? falta : 0n);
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
