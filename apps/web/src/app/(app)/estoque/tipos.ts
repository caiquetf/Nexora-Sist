/**
 * O formato que a API de Estoque devolve.
 *
 * Aqui, e nao em `@nexora/contracts`: contratos e o que o KERNEL publica, e um
 * modulo de negocio nao deve empurrar tipo para dentro dele - senao o pacote
 * compartilhado cresce a cada modulo e volta a acoplar tudo a tudo.
 */
export interface DepositoResumo {
  readonly id: string;
  readonly branchId: string;
  readonly code: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly isActive: boolean;
  readonly allowNegative: boolean;
}

export interface LinhaDeSaldo {
  readonly warehouseId: string;
  readonly warehouseName: string;
  readonly productId: string;
  readonly sku: string;
  readonly productName: string;
  readonly unitCode: string;
  readonly quantity: string;
  readonly averageCost: string;
  readonly minimum: string | null;
  readonly maximum: string | null;
}

export interface PaginaDeSaldos {
  readonly items: readonly LinhaDeSaldo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface LinhaDoHistorico {
  readonly id: string;
  readonly kind: string;
  readonly quantity: string;
  readonly unitCost: string | null;
  readonly origin: string;
  readonly notes: string | null;
  readonly reversesId: string | null;
  readonly transferId: string | null;
  readonly occurredAt: string;
  readonly warehouseId: string;
  readonly warehouseName: string;
}

export interface ContagemResumo {
  readonly id: string;
  readonly warehouseId: string;
  readonly status: string;
  readonly notes: string | null;
  readonly startedAt: string;
  readonly closedAt: string | null;
}

export interface LinhaDaContagem {
  readonly id: string;
  readonly productId: string;
  readonly sku: string;
  readonly productName: string;
  readonly expectedQuantity: string;
  readonly countedQuantity: string;
  readonly difference: string;
  readonly notes: string | null;
}

export interface ContagemDetalhe extends ContagemResumo {
  readonly itens: readonly LinhaDaContagem[];
  readonly divergentes: number;
}

/** Como cada tipo de movimento aparece na tela. */
export const ROTULO_DE_MOVIMENTO: Readonly<Record<string, string>> = Object.freeze({
  in: "Entrada",
  out: "Saída",
  adjust_in: "Ajuste (+)",
  adjust_out: "Ajuste (−)",
  transfer_in: "Transferência (entrada)",
  transfer_out: "Transferência (saída)",
  loss: "Quebra/avaria",
});

/** Uma linha do relatorio de quebras, como a API devolve. */
export interface LinhaDeQuebra {
  readonly id: string;
  readonly occurredAt: string;
  readonly productId: string;
  readonly sku: string;
  readonly productName: string;
  readonly warehouseName: string;
  readonly quantity: string;
  readonly unitCost: string;
  readonly total: string;
  readonly reason: string;
  readonly createdBy: string | null;
  readonly reversed: boolean;
}

export interface RelatorioDeQuebras {
  readonly from: string;
  readonly to: string;
  readonly items: readonly LinhaDeQuebra[];
  readonly totalQuantity: string;
  readonly totalCost: string;
}

export const ROTULO_DE_ORIGEM: Readonly<Record<string, string>> = Object.freeze({
  manual: "Manual",
  import: "Importação",
  count: "Inventário",
  sale: "Venda",
  purchase: "Compra",
  transfer: "Transferência",
  reversal: "Estorno",
});

/** Quantidade como a pessoa le: sem os zeros que o `numeric(18,6)` carrega. */
export function quantidadeLegivel(valor: string): string {
  const limpo = valor.includes(".") ? valor.replace(/0+$/, "").replace(/\.$/, "") : valor;
  return limpo === "" || limpo === "-" ? "0" : limpo;
}
