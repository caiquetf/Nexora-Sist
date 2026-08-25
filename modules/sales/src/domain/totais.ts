/**
 * A conta do documento, em aritmetica inteira.
 *
 * Tudo em `string` e somado por BigInt, e nao em `number`: `0.1 + 0.2` em ponto
 * flutuante binario nao e `0.3`, e num pedido essa diferenca vira o centavo que
 * nao fecha com a nota - o tipo de divergencia que ninguem consegue explicar
 * para o cliente.
 */

/**
 * A aritmetica de escala vem do KERNEL.
 *
 * `paraInteiro`, `paraTexto` e `somarDecimais` eram identicas as de
 * `finance/domain/lancamento.ts`, escritas com semanas de distancia - e
 * Compras precisaria de uma terceira copia. Duas copias ja sao duas chances de
 * divergir, e a divergencia apareceria como um total que nao bate, sem erro
 * nenhum.
 */
import { ESCALA_DO_BANCO as ESCALA, paraInteiro, paraTexto, somarDecimais } from "@nexora/core";

/** Reexportado: quem ja importava daqui continua funcionando. */
export { somarDecimais };

export interface ItemParaCalculo {
  readonly quantity: string;
  readonly unitPrice: string;
  /** Desconto em VALOR, ja aplicado sobre a linha inteira. */
  readonly discount?: string;
}

export interface TotaisDoDocumento {
  readonly itemsTotal: string;
  readonly discount: string;
  readonly addition: string;
  readonly freight: string;
  readonly total: string;
}

/** `quantidade * preco - desconto`, sem passar por ponto flutuante. */
export function totalDoItem(item: ItemParaCalculo): string {
  const quantidade = paraInteiro(item.quantity);
  const preco = paraInteiro(item.unitPrice);
  // Duas escalas multiplicadas dao o dobro da escala; volta para uma.
  const bruto = (quantidade * preco) / 10n ** BigInt(ESCALA);
  const liquido = bruto - paraInteiro(item.discount ?? "0");
  if (liquido < 0n) {
    // Desconto maior que a linha nao e desconto: e um erro de digitacao que
    // viraria credito ao cliente sem ninguem ter decidido isso.
    throw new RangeError("o desconto do item é maior que o valor da linha");
  }
  return paraTexto(liquido);
}

/**
 * Os totais do documento.
 *
 * A ordem importa e e a que o cliente le na nota: soma dos itens, menos o
 * desconto do documento, mais acrescimo, mais frete. Frete DEPOIS do desconto -
 * um desconto negociado sobre a mercadoria nao pode comer o frete, que e custo
 * de terceiro.
 */
export function totaisDoDocumento(
  itens: readonly ItemParaCalculo[],
  extras: {
    readonly discount?: string;
    readonly addition?: string;
    readonly freight?: string;
  } = {},
): TotaisDoDocumento {
  const itemsTotal = itens.reduce((soma, item) => soma + paraInteiro(totalDoItem(item)), 0n);
  const discount = paraInteiro(extras.discount ?? "0");
  const addition = paraInteiro(extras.addition ?? "0");
  const freight = paraInteiro(extras.freight ?? "0");

  if (discount > itemsTotal) {
    throw new RangeError("o desconto é maior que o total dos itens");
  }

  return {
    itemsTotal: paraTexto(itemsTotal),
    discount: paraTexto(discount),
    addition: paraTexto(addition),
    freight: paraTexto(freight),
    total: paraTexto(itemsTotal - discount + addition + freight),
  };
}

/**
 * A comissao do vendedor.
 *
 * Sobre a mercadoria, e NAO sobre o frete: frete e custo de terceiro que passa
 * pela empresa, e pagar comissao sobre ele seria pagar o vendedor pelo trabalho
 * da transportadora. O acrescimo entra porque e receita da venda.
 */
export function comissaoDaVenda(totais: TotaisDoDocumento, percentual: string): string {
  const base =
    paraInteiro(totais.itemsTotal) - paraInteiro(totais.discount) + paraInteiro(totais.addition);
  const taxa = paraInteiro(percentual);
  const valor = (base * taxa) / (100n * 10n ** BigInt(ESCALA));
  return paraTexto(valor < 0n ? 0n : valor);
}
