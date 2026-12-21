/**
 * O cartao fidelidade, em regra pura.
 *
 * "A cada R$ 100 em compras, um selo" e POR COMPRA, e nao acumula fracao: uma
 * compra de R$ 150 da um selo, e os R$ 50 nao ficam guardados para a proxima.
 * Compra com desconto de pagamento nao ganha selo: o cliente escolhe um dos
 * dois.
 *
 * O banco calcula de novo no gatilho (sales:0008) e e ele quem vale; esta
 * funcao existe para a aplicacao saber ANTES se vai haver selo, e nao gravar um
 * lancamento que o banco recusaria.
 */
import { paraInteiro, paraTexto } from "@nexora/core";

export function selosDaCompra(
  totalPago: string,
  passo: string,
  descontoDePagamento: string,
): number {
  const p = paraInteiro(passo);
  if (p <= 0n || paraInteiro(descontoDePagamento) > 0n) return 0;
  const total = paraInteiro(totalPago);
  if (total <= 0n) return 0;
  return Number(total / p);
}

/**
 * Quanto do premio entra nesta compra: o valor do premio, ou o que a compra
 * custa, o que for menor. O resto se perde - e a regra da loja, para o premio
 * nao virar credito retirado em velas a semana inteira.
 */
export function premioNaCompra(valorDoPremio: string, totalAntesDoPremio: string): string {
  const premio = paraInteiro(valorDoPremio);
  const total = paraInteiro(totalAntesDoPremio);
  if (premio <= 0n || total <= 0n) return paraTexto(0n);
  return paraTexto(premio < total ? premio : total);
}
