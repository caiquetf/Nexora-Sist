import { paraEan13 } from "../../../etiquetas/ean13";
import type { ModeloDeEtiqueta } from "../../../etiquetas/etiqueta";

/** Uma linha da fila de etiquetas, como a API a devolve. */
export interface ItemDaFila {
  readonly id: string;
  readonly productId: string;
  readonly sku: string;
  readonly barcode: string | null;
  readonly name: string;
  readonly labelName: string;
  readonly salePrice: string | null;
  readonly size: string | null;
  readonly quantity: number;
  readonly model: ModeloDeEtiqueta;
}

export interface ParaAFila {
  readonly productId: string;
  readonly quantity: number;
  /** Sem modelo, vale o tipo de etiqueta da ficha do produto. */
  readonly model?: ModeloDeEtiqueta;
}

export type RespostaDaFila =
  | { readonly ok: true; readonly itens: readonly ItemDaFila[] }
  | { readonly ok: false; readonly mensagem: string };

/**
 * O que impede a linha de sair na folha, ou null. Num modulo comum, e nao no
 * componente de cliente: a folha, que e do servidor, usa a mesma regra.
 */
export function problemaDaLinha(item: Pick<ItemDaFila, "barcode" | "salePrice">): string | null {
  if (!paraEan13(item.barcode)) return "sem código de barras de 13 dígitos";
  if (item.salePrice === null) return "sem preço de venda";
  return null;
}
