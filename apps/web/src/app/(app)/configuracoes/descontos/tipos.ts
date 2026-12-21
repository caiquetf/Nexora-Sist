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
