import { paraInteiro, paraTexto } from "./lancamento.js";
import type { LadoDoLancamento } from "./conta.js";

/** `receivable` = alguem me deve; `payable` = eu devo. */
export const ESPECIES = ["receivable", "payable"] as const;
export type EspecieDoTitulo = (typeof ESPECIES)[number];

export interface PernasDaBaixa {
  readonly accountId: string;
  readonly side: LadoDoLancamento;
  readonly amount: string;
  readonly memo: string;
}

/**
 * As pernas do lancamento de EMISSAO de um titulo.
 *
 * A receber: debita a conta do titulo (Clientes) e credita a contrapartida
 * (Receita) - alguem passa a dever, e a receita nasce. A pagar espelha.
 */
export function pernasDaEmissao(
  especie: EspecieDoTitulo,
  contaDoTitulo: string,
  contrapartida: string,
  valor: string,
): readonly PernasDaBaixa[] {
  const [debito, credito] =
    especie === "receivable" ? [contaDoTitulo, contrapartida] : [contrapartida, contaDoTitulo];
  return [
    { accountId: debito, side: "debit", amount: valor, memo: "Emissão do título" },
    { accountId: credito, side: "credit", amount: valor, memo: "Emissão do título" },
  ];
}

export interface ContasDaBaixa {
  /** A conta do titulo: Clientes, ou Fornecedores. */
  readonly contaDoTitulo: string;
  /** Onde o dinheiro entra ou sai: banco, caixa. */
  readonly contaFinanceira: string;
  /** Desconto concedido (a receber) ou obtido (a pagar). */
  readonly contaDeDesconto?: string | null;
  /** Juro recebido (a receber) ou pago (a pagar). */
  readonly contaDeJuros?: string | null;
}

/**
 * As pernas do lancamento de BAIXA.
 *
 * O `principal` e quanto do titulo foi amortizado; `desconto` e `juros` sao
 * fatos DIFERENTES, com contas proprias. Somar juro ao principal faria um
 * titulo de 100 aparecer com 110 amortizados de um principal de 100 - e o
 * titulo nunca fecharia. Separa-los e o que faz o dinheiro que entrou no banco
 * (`principal - desconto + juros`) bater com o razao.
 *
 * A receber, recebendo 100 com 5 de desconto e 2 de juro:
 *
 *     debito  Banco     97   (o que entrou de fato)
 *     debito  Desconto   5   (despesa: dinheiro que se deixou de receber)
 *     credito Clientes 100   (a divida amortizada)
 *     credito Juros      2   (receita)
 *
 * Debitos 102, creditos 102.
 */
export function pernasDaBaixa(
  especie: EspecieDoTitulo,
  contas: ContasDaBaixa,
  valores: { principal: string; desconto?: string | null; juros?: string | null },
): readonly PernasDaBaixa[] {
  const principal = paraInteiro(valores.principal);
  const desconto = paraInteiro(valores.desconto ?? "0");
  const juros = paraInteiro(valores.juros ?? "0");
  const liquido = principal - desconto + juros;

  if (liquido < 0n) {
    throw new RangeError("o desconto não pode passar do principal mais os juros");
  }
  if (desconto > 0n && !contas.contaDeDesconto) {
    throw new RangeError("informe a conta de desconto");
  }
  if (juros > 0n && !contas.contaDeJuros) {
    throw new RangeError("informe a conta de juros");
  }

  // A receber, o dinheiro ENTRA: banco no debito, titulo no credito. A pagar
  // espelha, e desconto e juro trocam de lado junto - desconto obtido e
  // receita, e nao despesa.
  const receber = especie === "receivable";
  const ladoDoFinanceiro: LadoDoLancamento = receber ? "debit" : "credit";
  const ladoDoTitulo: LadoDoLancamento = receber ? "credit" : "debit";
  const ladoDoDesconto: LadoDoLancamento = receber ? "debit" : "credit";
  const ladoDosJuros: LadoDoLancamento = receber ? "credit" : "debit";

  const pernas: PernasDaBaixa[] = [];
  if (liquido > 0n) {
    pernas.push({
      accountId: contas.contaFinanceira,
      side: ladoDoFinanceiro,
      amount: paraTexto(liquido),
      memo: "Baixa do título",
    });
  }
  pernas.push({
    accountId: contas.contaDoTitulo,
    side: ladoDoTitulo,
    amount: paraTexto(principal),
    memo: "Baixa do título",
  });
  if (desconto > 0n) {
    pernas.push({
      accountId: contas.contaDeDesconto!,
      side: ladoDoDesconto,
      amount: paraTexto(desconto),
      memo: receber ? "Desconto concedido" : "Desconto obtido",
    });
  }
  if (juros > 0n) {
    pernas.push({
      accountId: contas.contaDeJuros!,
      side: ladoDosJuros,
      amount: paraTexto(juros),
      memo: receber ? "Juros recebidos" : "Juros pagos",
    });
  }
  return pernas;
}

/** Espelha as pernas: e o estorno de qualquer lancamento. */
export function espelhar(pernas: readonly PernasDaBaixa[]): readonly PernasDaBaixa[] {
  return pernas.map((p) => ({
    ...p,
    side: p.side === "debit" ? ("credit" as const) : ("debit" as const),
  }));
}
