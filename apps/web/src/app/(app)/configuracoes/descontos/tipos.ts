export interface LimiteDaPessoa {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
  /** O que vale agora; null e sem limite. */
  readonly limitPercent: string | null;
  /** Limite proprio, ou o padrao da loja? */
  readonly proprio: boolean;
}

export interface PoliticaDeDesconto {
  readonly defaultLimitPercent: string;
  /** "No Pix ou no dinheiro, 10%": 0 e sem desconto de pagamento. */
  readonly paymentDiscountPercent: string;
  readonly paymentDiscountMethods: readonly string[];
  readonly pessoas: readonly LimiteDaPessoa[];
}

/** "20.0000" vira "20%"; null vira "sem limite". */
export function rotuloDoLimite(limite: string | null): string {
  if (limite === null) return "sem limite";
  const n = Number(limite);
  return Number.isFinite(n)
    ? `${n.toLocaleString("pt-BR", { maximumFractionDigits: 4 })}%`
    : limite;
}

/** As formas em que o desconto de pagamento pode valer, na ordem da tela. */
export const FORMAS_DO_DESCONTO = [
  { valor: "cash", rotulo: "Dinheiro" },
  { valor: "pix", rotulo: "Pix" },
  { valor: "debit", rotulo: "Débito" },
  { valor: "credit", rotulo: "Crédito" },
  { valor: "voucher", rotulo: "Vale" },
  { valor: "other", rotulo: "Outra" },
] as const;
