/**
 * O pedido que chega de FORA, e por que ele nao vira venda sozinho.
 *
 * Todo outro documento deste sistema nasce de alguem autenticado, dentro da
 * empresa, que respondera por ele. O pedido da loja nasce de um desconhecido na
 * internet, ou de um marketplace que reentrega o mesmo aviso tres vezes quando
 * nao recebe confirmacao rapido.
 *
 * Por isso ele tem tabela propria e um estado a mais no comeco. `recebido` nao
 * e burocracia: e o lugar onde um pedido pode ser examinado, recusado ou
 * cancelado pelo cliente ANTES de existir como venda - e antes de baixar
 * estoque, gerar titulo e entrar no faturamento. Gravar direto como venda
 * tornaria cada teste de fraude e cada duplicata do marketplace um estorno
 * contabil.
 */

/**
 * Os quatro estados, e o que cada um significa para o galpao.
 *
 *   recebido    chegou do canal. Nao e venda. Segura estoque, nao baixa.
 *   aceito      virou venda no modulo Vendas. Daqui em diante quem manda e Vendas.
 *   recusado    a empresa nao vai atender (fraude, endereco impossivel, preco errado).
 *   cancelado   o cliente ou o canal desistiu antes do aceite.
 *
 * `recusado` e `cancelado` sao separados de proposito, apesar de terminarem no
 * mesmo lugar. Quem recusou foi a empresa; quem cancelou foi o cliente. A
 * diferenca importa no dia em que alguem perguntar por que a taxa de
 * cancelamento subiu - e num marketplace, as duas contam em indicadores
 * diferentes e uma delas pune a conta.
 */
export const ESTADOS_DO_PEDIDO = ["recebido", "aceito", "recusado", "cancelado"] as const;
export type EstadoDoPedido = (typeof ESTADOS_DO_PEDIDO)[number];

/**
 * As transicoes, e a ausencia que define o desenho.
 *
 * De `aceito` nao sai NADA. Depois que o pedido virou venda, quem tem estado e
 * a venda: ela e que e confirmada, faturada, entregue ou devolvida. Um pedido
 * de loja que continuasse mudando de estado depois do aceite seria um segundo
 * lugar afirmando a situacao do mesmo negocio - e no dia em que os dois
 * discordassem, ninguem saberia qual esta certo (CLAUDE.md, defeito 4).
 *
 * Desfazer uma venda ja aceita e uma DEVOLUCAO, no modulo de Vendas, com
 * estoque de volta e titulo estornado. Nao e um botao aqui.
 */
export const TRANSICOES: Readonly<Record<EstadoDoPedido, readonly EstadoDoPedido[]>> =
  Object.freeze({
    recebido: ["aceito", "recusado", "cancelado"],
    aceito: [],
    recusado: [],
    cancelado: [],
  });

export function podeIrPara(de: EstadoDoPedido, para: EstadoDoPedido): boolean {
  return TRANSICOES[de].includes(para);
}

/**
 * A frase de recusa, dita para quem esta com o pedido na tela.
 *
 * "Transicao invalida" manda a pessoa perguntar a outra pessoa. O que ela
 * precisa saber e o que ja aconteceu com aquele pedido e qual e o caminho
 * agora - e no caso do aceito, que o caminho fica em outro lugar.
 */
export function motivoDeNaoPoder(de: EstadoDoPedido, para: EstadoDoPedido): string | null {
  if (podeIrPara(de, para)) return null;

  if (de === "aceito") {
    return "Este pedido já virou venda. Para desfazê-lo, use a devolução no módulo de Vendas — assim o estoque volta e o título é estornado.";
  }
  if (de === "recusado") return "Este pedido foi recusado, e um pedido recusado não é reaberto.";
  if (de === "cancelado") {
    return "Este pedido foi cancelado pelo cliente, e um pedido cancelado não é reaberto.";
  }
  return `Um pedido ${de} não pode ir para ${para}.`;
}

/**
 * O pedido ainda segura estoque?
 *
 * So `recebido`. Depois do aceite quem segura e a venda - contar os dois somaria
 * a mesma peca duas vezes e faria a loja anunciar menos do que tem, o erro
 * oposto e igualmente caro: prateleira cheia e vitrine dizendo "esgotado".
 */
export function seguraEstoque(estado: EstadoDoPedido): boolean {
  return estado === "recebido";
}

/** Estados terminais: nao muda mais, e a tela nao oferece botao. */
export function encerrado(estado: EstadoDoPedido): boolean {
  return TRANSICOES[estado].length === 0;
}

/**
 * Por que um pedido foi recusado. Obrigatorio, e nao livre.
 *
 * Livre viraria "erro" em noventa por cento das linhas, e a pergunta que
 * importa - "estamos recusando muito por qual motivo?" - deixaria de ter
 * resposta. Fechado, ela vira uma consulta.
 */
export const MOTIVOS_DE_RECUSA = [
  "sem_estoque",
  "suspeita_de_fraude",
  "endereco_invalido",
  "preco_incorreto",
  "outro",
] as const;
export type MotivoDeRecusa = (typeof MOTIVOS_DE_RECUSA)[number];

export const ROTULO_DO_MOTIVO: Readonly<Record<MotivoDeRecusa, string>> = Object.freeze({
  sem_estoque: "Sem estoque",
  suspeita_de_fraude: "Suspeita de fraude",
  endereco_invalido: "Endereço inválido ou fora da área de entrega",
  preco_incorreto: "Preço anunciado estava incorreto",
  outro: "Outro",
});
