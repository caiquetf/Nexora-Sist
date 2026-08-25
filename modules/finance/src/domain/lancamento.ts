import type { LadoDoLancamento } from "./conta.js";
import { paraInteiro, paraTexto } from "@nexora/core";

/**
 * A conferencia de partidas dobradas, em TypeScript.
 *
 * O banco ja garante isto por CONSTRAINT TRIGGER diferida (migration 0001), e a
 * garantia que vale e a dele - nenhum caminho escapa. Esta funcao existe para
 * outra coisa: dar mensagem legivel enquanto a pessoa ainda esta com o
 * formulario aberto, em vez de um erro de constraint no COMMIT.
 *
 * Ela compara na ESCALA DO BANCO - seis casas, de `numeric(18,6)` -, e nao nas
 * casas decimais da moeda. A distincao nao e detalhe: o kernel oferece
 * `entryImbalance`, que arredonda por moeda, e usa-lo aqui criaria uma regra
 * MAIS FROUXA que a do banco. Um lancamento com diferenca de 0,000001 passaria
 * pela conferencia amigavel e morreria no COMMIT, com o erro do PostgreSQL,
 * longe do campo errado. Espelhar o banco exatamente e o unico jeito de a
 * mensagem boa e a garantia dura concordarem sempre.
 */
export interface LinhaParaLancar {
  readonly accountId: string;
  readonly side: LadoDoLancamento;
  readonly amount: string;
  readonly costCenterId?: string | null;
  readonly partnerId?: string | null;
  readonly memo?: string | null;
}

export interface Desequilibrio {
  readonly debitos: string;
  readonly creditos: string;
  readonly diferenca: string;
}

/**
 * A aritmetica vem do KERNEL.
 *
 * Estas duas funcoes eram identicas as de `sales/domain/totais.ts`, escritas
 * com semanas de distancia - e Compras precisaria de uma terceira copia. Duas
 * copias ja sao duas chances de divergir, e a divergencia apareceria como um
 * total que nao bate, sem erro nenhum. Reexportadas daqui para que quem ja
 * importa de `../domain/lancamento.js` continue funcionando.
 */
export { paraInteiro, paraTexto };

/** `null` quando fecha; o desequilibrio quando nao. */
export function conferirFechamento(linhas: readonly LinhaParaLancar[]): Desequilibrio | null {
  const somaDe = (lado: LadoDoLancamento): bigint =>
    linhas.filter((l) => l.side === lado).reduce((total, l) => total + paraInteiro(l.amount), 0n);

  const debitos = somaDe("debit");
  const creditos = somaDe("credit");
  if (debitos === creditos) return null;
  return {
    debitos: paraTexto(debitos),
    creditos: paraTexto(creditos),
    diferenca: paraTexto(debitos - creditos),
  };
}

/**
 * Um lancamento precisa das DUAS pernas.
 *
 * A conferencia de fechamento sozinha nao pega o caso de uma perna so: com uma
 * linha de debito e nenhuma de credito, a diferenca e o proprio valor e o erro
 * aparece - mas com ZERO linhas de cada lado a soma tambem e zero, e "fecha".
 * Este e o erro de digitacao mais comum, e merece mensagem propria.
 */
export function temAsDuasPernas(linhas: readonly LinhaParaLancar[]): boolean {
  return linhas.some((l) => l.side === "debit") && linhas.some((l) => l.side === "credit");
}
