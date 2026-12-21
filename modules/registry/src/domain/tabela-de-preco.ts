/**
 * O preco de um produto para um cliente.
 *
 * Ordem fixa e curta, como o preco do anuncio no e-commerce: "por que este
 * terco saiu R$ 12 para a paroquia?" precisa de resposta em um passo.
 *
 *   1. o preco FIXO do produto na tabela do cliente, se houver
 *   2. o preco de venda do produto com o AJUSTE da tabela
 *   3. sem tabela (ou tabela desativada), o preco de venda
 *
 * Tabela desativada volta ao preco de venda, e nao ao preco fixo: desativar
 * e "esta politica acabou", e manter metade dela valendo seria pior do que
 * qualquer das duas respostas.
 */

import { toDecimal, toStoredAmount } from "@nexora/core";

export interface TabelaDoCliente {
  readonly isActive: boolean;
  /** Texto decimal: "-10" e dez por cento abaixo. */
  readonly adjustmentPercent: string;
  /** Preco fixo deste produto na tabela, se houver. */
  readonly precoFixo: string | null;
}

export function precoParaOCliente(
  precoDeVenda: string | null,
  tabela: TabelaDoCliente | null,
  moeda: string,
): string | null {
  if (!tabela || !tabela.isActive) return precoDeVenda;
  if (tabela.precoFixo !== null) return tabela.precoFixo;
  if (precoDeVenda === null) return null;

  // Arredonda pela MOEDA: o preco que sai na etiqueta e no pedido tem centavos,
  // e "R$ 26,505" no documento nao bate com o que o cliente le no cupom.
  const fator = toDecimal(1).plus(toDecimal(tabela.adjustmentPercent).dividedBy(100));
  return toStoredAmount(toDecimal(precoDeVenda).times(fator), moeda);
}
