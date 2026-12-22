import type { BadgeTone } from "../../../ui";

/**
 * O que a API da Central devolve, e os rotulos de cada valor fechado.
 *
 * Fora dos componentes "use client" de proposito: as paginas (servidor) usam
 * os mesmos rotulos.
 */

export type Situacao = "unlicensed" | "perpetual" | "active" | "expiring" | "grace" | "expired";
export type SituacaoDaCobranca = "open" | "overdue" | "paid" | "canceled";

export interface Plano {
  readonly id: string;
  readonly name: string;
  readonly edition: string;
  readonly billingModel: "subscription" | "perpetual";
  readonly modules: readonly string[];
  readonly maxUsers: number | null;
  readonly maxBranches: number | null;
  readonly maxCompanies: number | null;
  readonly price: string;
  readonly termMonths: number;
  readonly graceDays: number;
  readonly isActive: boolean;
  readonly installationCount: number;
}

export interface Modulo {
  readonly id: string;
  readonly name: string;
}

export interface Licenca {
  readonly id: string;
  readonly licenseId: string;
  readonly edition: string;
  readonly billingModel: "subscription" | "perpetual";
  readonly modules: readonly string[];
  readonly validUntil: string | null;
  readonly perpetualSince: string | null;
  readonly maintenanceUntil: string | null;
  readonly graceDays: number | null;
  readonly issuedAt: string;
  readonly planName: string | null;
}

export interface Cobranca {
  readonly id: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly installationId: string | null;
  readonly installationCode: string | null;
  readonly description: string;
  readonly amount: string;
  readonly dueDate: string;
  readonly paidOn: string | null;
  readonly paidAmount: string | null;
  readonly paymentMethod: string | null;
  readonly canceledAt: string | null;
  readonly cancelReason: string | null;
  readonly notes: string | null;
  readonly status: SituacaoDaCobranca;
}

export interface Instalacao {
  readonly id: string;
  readonly code: string;
  readonly label: string | null;
  readonly planId: string | null;
  readonly planName: string | null;
  readonly isActive: boolean;
  readonly situation: Situacao;
  readonly lastLicense: Licenca | null;
}

export interface InstalacaoDetalhe extends Instalacao {
  readonly notes: string | null;
  readonly client: { readonly id: string; readonly name: string; readonly document: string };
  readonly licenses: readonly Licenca[];
  readonly charges: readonly Cobranca[];
}

export interface ClienteResumo {
  readonly id: string;
  readonly name: string;
  readonly document: string;
  readonly phone: string | null;
  readonly isActive: boolean;
  readonly installationCount: number;
  readonly openAmount: string;
  readonly overdueAmount: string;
}

export interface ClienteDetalhe {
  readonly id: string;
  readonly name: string;
  readonly document: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly notes: string | null;
  readonly isActive: boolean;
  readonly installations: readonly Instalacao[];
  readonly charges: readonly Cobranca[];
}

export interface Painel {
  readonly activeClients: number;
  readonly installations: Readonly<Record<Situacao, number>>;
  readonly openAmount: string;
  readonly overdueAmount: string;
  readonly overdueCount: number;
  readonly receivedThisMonth: string;
  readonly attention: readonly (Instalacao & { clientId: string; clientName: string })[];
  readonly overdueCharges: readonly Cobranca[];
}

export const SITUACAO: Record<Situacao, { rotulo: string; tom: BadgeTone }> = {
  unlicensed: { rotulo: "Sem licença", tom: "neutral" },
  perpetual: { rotulo: "Perpétua", tom: "success" },
  active: { rotulo: "Em dia", tom: "success" },
  expiring: { rotulo: "Vence em breve", tom: "warning" },
  grace: { rotulo: "Vencida, em carência", tom: "warning" },
  expired: { rotulo: "Vencida", tom: "danger" },
};

export const SITUACAO_DA_COBRANCA: Record<SituacaoDaCobranca, { rotulo: string; tom: BadgeTone }> =
  {
    open: { rotulo: "Em aberto", tom: "neutral" },
    overdue: { rotulo: "Vencida", tom: "danger" },
    paid: { rotulo: "Paga", tom: "success" },
    canceled: { rotulo: "Cancelada", tom: "neutral" },
  };

export const EDICAO: Record<string, string> = {
  starter: "Starter",
  professional: "Professional",
  business: "Business",
  enterprise: "Enterprise",
};

export const MODELO: Record<string, string> = {
  subscription: "Assinatura",
  perpetual: "Perpétua",
};

export const FORMA: Record<string, string> = {
  pix: "Pix",
  cash: "Dinheiro",
  card: "Cartão",
  boleto: "Boleto",
  transfer: "Transferência",
  other: "Outra",
};

export function reais(valor: string | null): string {
  const numero = Number.parseFloat(valor ?? "");
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(numero);
}

/** "2026-03-10" ou ISO completo, no calendario de quem le. */
export function data(valor: string | null): string {
  if (!valor) return "—";
  const instante = valor.length === 10 ? new Date(`${valor}T12:00:00Z`) : new Date(valor);
  if (Number.isNaN(instante.getTime())) return "—";
  return instante.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

/** O que a licenca libera, numa linha. */
export function validade(l: Licenca | null): string {
  if (!l) return "Nenhuma licença emitida";
  if (l.billingModel === "perpetual") {
    return `Perpétua, manutenção até ${data(l.maintenanceUntil)}`;
  }
  return `Assinatura até ${data(l.validUntil)}`;
}

export function limite(n: number | null): string {
  return n === null ? "ilimitado" : String(n);
}

export function prazo(p: Pick<Plano, "billingModel" | "termMonths">): string {
  const meses = p.termMonths === 1 ? "1 mês" : `${p.termMonths} meses`;
  return p.billingModel === "perpetual"
    ? `${meses} de manutenção`
    : `cada pagamento cobre ${meses}`;
}

export function mensagemDeRecusa(code: string, mensagem: string): string {
  if (code === "MODULE_NOT_ACTIVE") {
    return "A Central de Licenças não está ativa nesta empresa. Ligue-a na tela Módulos.";
  }
  if (code === "MODULE_NOT_LICENSED") {
    return "A Central de Licenças não está na licença desta instalação.";
  }
  if (code === "PERMISSION_DENIED") return "Você não tem permissão para ver a Central de Licenças.";
  return mensagem;
}

/** O texto pronto para mandar ao cliente pelo WhatsApp. */
export function mensagemParaOCliente(envelope: string): string {
  return [
    "Licença do NEXORA:",
    "",
    envelope,
    "",
    "Para aplicar: abra o NEXORA > Administração > Licença, cole o texto acima na caixa " +
      '"Licença" e clique em Aplicar.',
  ].join("\n");
}
