/**
 * Sinal de encomenda: o dinheiro que chega antes da mercadoria.
 *
 * Regra pura. Quando cabe sinal e quanto se pode devolver, o BANCO decide
 * (migration 0005); aqui fica o que a tela e o Financeiro precisam calcular.
 */
import { paraInteiro, paraTexto } from "@nexora/core";

export const FORMAS_DO_SINAL = ["cash", "pix", "debit", "credit", "transfer", "other"] as const;
export type FormaDoSinal = (typeof FORMAS_DO_SINAL)[number];

export const ESPECIES_DO_SINAL = ["deposit", "refund"] as const;
export type EspecieDoSinal = (typeof ESPECIES_DO_SINAL)[number];

export interface LancamentoDeSinal {
  readonly kind: EspecieDoSinal;
  readonly amount: string;
  /** Data do lancamento, AAAA-MM-DD, no fuso da loja. */
  readonly date: string;
}

/** O que falta pagar: o total menos o sinal. Nunca negativo. */
export function saldoAPagar(total: string, depositTotal: string): string {
  const falta = paraInteiro(total) - paraInteiro(depositTotal);
  return paraTexto(falta > 0n ? falta : 0n);
}

/**
 * Os sinais como o Financeiro deve baixa-los: um valor LIQUIDO por dia, cada
 * um com a data em que o dinheiro de fato entrou.
 *
 * Por dia, e nao um valor so na data da entrega: o fluxo de caixa precisa
 * mostrar o sinal no dia em que ele chegou, e nao no dia em que a imagem
 * ficou pronta. Uma devolucao abate primeiro o proprio dia e depois os sinais
 * mais RECENTES - devolve-se o dinheiro que acabou de entrar, e nao o do mes
 * passado.
 *
 * A soma do resultado e sempre o liquido (sinais - devolucoes); dia sem saldo
 * positivo some, porque baixa de valor zero nao e baixa.
 */
export function sinaisPorDia(
  lancamentos: readonly LancamentoDeSinal[],
): readonly { readonly date: string; readonly amount: string }[] {
  const porDia = new Map<string, bigint>();
  for (const l of [...lancamentos].sort((a, b) => a.date.localeCompare(b.date))) {
    const valor = paraInteiro(l.amount);
    porDia.set(l.date, (porDia.get(l.date) ?? 0n) + (l.kind === "deposit" ? valor : -valor));
  }

  const dias = [...porDia.entries()].map(([date, valor]) => ({ date, valor }));
  // Dia com saldo negativo: a devolucao passou do que entrou naquele dia. O
  // excesso sai dos dias ANTERIORES, do mais recente para o mais antigo.
  for (let i = 0; i < dias.length; i++) {
    let deficit = dias[i]!.valor < 0n ? -dias[i]!.valor : 0n;
    if (deficit === 0n) continue;
    dias[i]!.valor = 0n;
    for (let j = i - 1; j >= 0 && deficit > 0n; j--) {
      const tira = dias[j]!.valor < deficit ? dias[j]!.valor : deficit;
      dias[j]!.valor -= tira;
      deficit -= tira;
    }
  }

  return dias
    .filter((d) => d.valor > 0n)
    .map((d) => ({ date: d.date, amount: paraTexto(d.valor) }));
}
