/** O formato que a API de Compras devolve. */
export interface CompraResumo {
  readonly id: string;
  readonly quoteNumber: string | null;
  readonly orderNumber: string | null;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly status: string;
  readonly total: string;
  readonly issuedAt: string;
  readonly expectedAt: string | null;
}

export interface LinhaDaCompra {
  readonly id: string;
  readonly productId: string;
  readonly description: string;
  readonly unitCode: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount: string;
  readonly total: string;
  readonly receivedQuantity: string;
  /** `quantity - receivedQuantity`. O que ainda cabe numa remessa. */
  readonly pendingQuantity: string;
}

export interface EventoDaCompra {
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly reason: string | null;
  readonly occurredAt: string;
}

export interface RecebimentoResumo {
  readonly id: string;
  readonly receiptNumber: string;
  readonly supplierDocument: string | null;
  readonly receivedAt: string;
  readonly warehouseId: string;
  readonly itemsTotal: string;
  readonly freight: string;
  readonly insurance: string;
  readonly otherCosts: string;
  readonly discount: string;
  readonly total: string;
  /** Registrado e ainda não aplicado ao estoque: cabe retomar. */
  readonly estoquePendente: boolean;
  readonly items: readonly {
    readonly orderItemId: string;
    readonly productId: string;
    readonly quantity: string;
    readonly unitCost: string;
    readonly totalCost: string;
  }[];
}

export interface CompraDetalhe extends CompraResumo {
  readonly branchId: string;
  readonly buyerId: string | null;
  readonly warehouseId: string | null;
  readonly paymentTerms: string | null;
  readonly itemsTotal: string;
  readonly discount: string;
  readonly freight: string;
  readonly insurance: string;
  readonly otherCosts: string;
  readonly notes: string | null;
  readonly items: readonly LinhaDaCompra[];
  readonly eventos: readonly EventoDaCompra[];
  readonly recebimentos: readonly RecebimentoResumo[];
  /** Para onde uma PESSOA pode levar este documento. Vem do servidor. */
  readonly proximos: readonly string[];
  readonly aceitaRecebimento: boolean;
}

export interface PaginaDeCompras {
  readonly items: readonly CompraResumo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/**
 * Como cada estado aparece na tela.
 *
 * O rotulo diz o que o documento E naquele momento - "Cotação", "Pedido",
 * "Recebido em parte" -, e nao o nome tecnico do estado. Quem fala com o
 * fornecedor usa essas palavras; `partially_received` nao e uma delas.
 */
export const ROTULO_DO_ESTADO: Readonly<Record<string, string>> = Object.freeze({
  quote: "Cotação",
  ordered: "Pedido emitido",
  partially_received: "Recebido em parte",
  received: "Recebido",
  cancelled: "Cancelado",
});

/**
 * O que o botao de cada transicao diz.
 *
 * So as MANUAIS estao aqui: recebimento nao se marca, se registra - e o estado
 * e consequencia do que entrou. Um botao "marcar como recebido" contradiria a
 * API, que recusa.
 */
export const ACAO_DO_ESTADO: Readonly<Record<string, string>> = Object.freeze({
  ordered: "Emitir pedido ao fornecedor",
  cancelled: "Cancelar",
});

export function dinheiro(valor: string, moeda: string): string {
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(numero);
}

/** Quantidade legivel: sem os zeros que o `numeric(18,6)` carrega. */
export function quantidadeLegivel(valor: string): string {
  const limpo = valor.includes(".") ? valor.replace(/0+$/, "").replace(/\.$/, "") : valor;
  return limpo === "" || limpo === "-" ? "0" : limpo;
}

/**
 * A condicao de pagamento em palavras.
 *
 * `"0"` e a vista, e mostrar "0 dias" faria quem le procurar o que ha de
 * errado com o campo.
 */
export function condicaoLegivel(termos: string | null): string {
  if (!termos || termos.trim() === "" || termos.trim() === "0") return "À vista";
  const prazos = termos.split("/").map((p) => p.trim());
  if (prazos.length === 1) return `${prazos[0]} dias`;
  return `${prazos.length}x — ${prazos.join(", ")} dias`;
}
