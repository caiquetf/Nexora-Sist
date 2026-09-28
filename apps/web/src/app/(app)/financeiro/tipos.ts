import { dataLocal } from "@nexora/contracts";

/** O que a API do Financeiro devolve. */
export interface ContaContabil {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly path: string;
  readonly kind: string;
  readonly normalSide: string;
  readonly isPostable: boolean;
  readonly isActive: boolean;
  readonly nivel: number;
}

export interface TituloResumo {
  readonly id: string;
  readonly number: string;
  readonly kind: string;
  readonly partnerId: string;
  readonly description: string | null;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly amount: string;
  readonly settledAmount: string;
  readonly openAmount: string;
  readonly status: string;
  readonly entryId: string;
}

export interface BaixaRegistrada {
  readonly id: string;
  readonly kind: string;
  readonly settlementDate: string;
  readonly amount: string;
  readonly discount: string;
  readonly interest: string;
  readonly entryId: string;
  readonly notes: string | null;
  readonly reversesId: string | null;
}

export interface TituloDetalhe extends TituloResumo {
  readonly branchId: string;
  readonly accountId: string;
  readonly costCenterId: string | null;
  readonly origin: string;
  readonly referenceId: string | null;
  readonly cancelledAt: string | null;
  readonly cancelReason: string | null;
  readonly baixas: readonly BaixaRegistrada[];
}

export interface PaginaDeTitulos {
  readonly items: readonly TituloResumo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface LinhaDoBalancete {
  readonly accountId: string;
  readonly code: string;
  readonly name: string;
  readonly kind: string;
  readonly normalSide: string;
  readonly debitos: string;
  readonly creditos: string;
  readonly saldo: string;
}

export interface Balancete {
  readonly linhas: readonly LinhaDoBalancete[];
  readonly totalDebito: string;
  readonly totalCredito: string;
  readonly diferenca: string;
}

export interface LinhaDoCaixa {
  readonly periodo: string;
  readonly entradas: string;
  readonly saidas: string;
  readonly saldo: string;
}

export interface FluxoDeCaixa {
  readonly realizado: readonly LinhaDoCaixa[];
  readonly previsto: readonly LinhaDoCaixa[];
  readonly totalRealizado: string;
  readonly totalPrevisto: string;
}

export interface ContaBancaria {
  readonly id: string;
  readonly name: string;
  readonly accountId: string;
}

/**
 * Como cada situacao do titulo aparece.
 *
 * "Em aberto" e "Parcial" dizem o que a pessoa PRECISA saber - quanto falta -,
 * e nao o nome tecnico do estado.
 */
export const ROTULO_DA_SITUACAO: Readonly<Record<string, string>> = Object.freeze({
  open: "Em aberto",
  partial: "Parcial",
  settled: "Quitado",
  cancelled: "Cancelado",
});

export const ROTULO_DA_ESPECIE: Readonly<Record<string, string>> = Object.freeze({
  receivable: "A receber",
  payable: "A pagar",
});

export const ROTULO_DA_NATUREZA: Readonly<Record<string, string>> = Object.freeze({
  asset: "Ativo",
  liability: "Passivo",
  equity: "Patrimônio",
  revenue: "Receita",
  expense: "Despesa",
});

export function dinheiro(valor: string, moeda: string): string {
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(numero);
}

export function data(iso: string): string {
  // `YYYY-MM-DD` sem hora: `new Date` o interpretaria como UTC e mostraria o
  // dia anterior no fuso do Brasil.
  const [ano, mes, dia] = iso.slice(0, 10).split("-");
  return dia && mes && ano ? `${dia}/${mes}/${ano}` : iso;
}

/**
 * Vencido, vence hoje, ou ainda tem prazo - para a lista destacar.
 *
 * "Hoje" e o dia de quem opera, e nao o de Greenwich: com a data em UTC, das
 * 21h a meia-noite o titulo que vencia hoje aparecia como vencido.
 */
export function urgencia(
  vencimento: string,
  situacao: string,
  hoje: string = dataLocal(),
): "vencido" | "hoje" | "futuro" {
  if (situacao === "settled" || situacao === "cancelled") return "futuro";
  if (vencimento < hoje) return "vencido";
  return vencimento === hoje ? "hoje" : "futuro";
}
