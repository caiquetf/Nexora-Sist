/** O formato que a API de Vendas devolve. */
export interface VendaResumo {
  readonly id: string;
  readonly quoteNumber: string | null;
  readonly orderNumber: string | null;
  readonly customerId: string;
  readonly customerName: string;
  readonly status: string;
  readonly total: string;
  readonly issuedAt: string;
  /** Data prometida ao cliente (AAAA-MM-DD), na encomenda. */
  readonly expectedDate: string | null;
  /** Sinal recebido, liquido das devolucoes. */
  readonly depositTotal: string;
}

export interface SinalDaVenda {
  readonly id: string;
  readonly kind: "deposit" | "refund";
  readonly amount: string;
  readonly method: string;
  readonly receivedAt: string;
  readonly notes: string | null;
}

export interface LinhaDaVenda {
  readonly id: string;
  readonly productId: string;
  readonly description: string;
  readonly unitCode: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount: string;
  readonly total: string;
}

export interface EventoDaVenda {
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly reason: string | null;
  readonly occurredAt: string;
}

export interface VendaDetalhe extends VendaResumo {
  /** Concluída, mas a mercadoria ainda não saiu: a baixa falhou e cabe retomar. */
  readonly baixaPendente: boolean;
  readonly branchId: string;
  readonly warehouseId: string | null;
  readonly salespersonId: string | null;
  readonly itemsTotal: string;
  readonly discount: string;
  readonly addition: string;
  readonly freight: string;
  readonly commissionRate: string | null;
  readonly commissionValue: string | null;
  readonly notes: string | null;
  readonly items: readonly LinhaDaVenda[];
  readonly eventos: readonly EventoDaVenda[];
  /** Para onde este documento pode ir a partir daqui. Vem do servidor. */
  readonly proximos: readonly string[];
  readonly sinais: readonly SinalDaVenda[];
  /** O que falta pagar: total menos o sinal. Calculado no servidor. */
  readonly saldoAPagar: string;
}

/** Como o dinheiro do sinal entrou. */
export const ROTULO_DA_FORMA: Readonly<Record<string, string>> = Object.freeze({
  cash: "Dinheiro",
  pix: "Pix",
  debit: "Cartão de débito",
  credit: "Cartão de crédito",
  transfer: "Transferência",
  other: "Outra",
});

/**
 * Data AAAA-MM-DD como a pessoa le, sem passar por fuso.
 *
 * `new Date("2027-01-15")` e meia-noite em UTC - que em Brasilia ainda e dia 14.
 * A data prometida mostraria um dia antes do combinado.
 */
export function dataLegivel(valor: string): string {
  const [ano, mes, dia] = valor.split("-");
  return `${dia}/${mes}/${ano}`;
}

export interface PaginaDeVendas {
  readonly items: readonly VendaResumo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/**
 * Como cada estado aparece na tela.
 *
 * O rotulo diz o que o documento E naquele momento - "Orçamento", "Pedido",
 * "Vendido" -, e nao o nome tecnico do estado. Quem atende o cliente fala essas
 * palavras; `fulfilled` nao e uma delas.
 */
export const ROTULO_DO_ESTADO: Readonly<Record<string, string>> = Object.freeze({
  quote: "Orçamento",
  confirmed: "Pedido",
  fulfilled: "Vendido",
  cancelled: "Cancelado",
  returned: "Devolvido",
});

/** O que o botao de cada transicao diz. */
export const ACAO_DO_ESTADO: Readonly<Record<string, string>> = Object.freeze({
  confirmed: "Confirmar pedido",
  fulfilled: "Concluir venda",
  cancelled: "Cancelar",
  returned: "Registrar devolução",
});

export function dinheiro(valor: string, moeda: string): string {
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(numero);
}

/**
 * Percentual legivel: `numeric(9,6)` guarda "5.000000", e ninguem escreve
 * "comissao de 5.000000%".
 */
export function percentual(valor: string): string {
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(numero);
}

/** Quantidade legivel: sem os zeros que o `numeric(18,6)` carrega. */
export function quantidadeLegivel(valor: string): string {
  const limpo = valor.includes(".") ? valor.replace(/0+$/, "").replace(/\.$/, "") : valor;
  return limpo === "" || limpo === "-" ? "0" : limpo;
}
