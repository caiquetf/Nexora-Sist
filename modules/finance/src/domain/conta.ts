/**
 * A natureza da conta, e o que "saldo positivo" significa em cada uma.
 *
 * Sem isto o balancete precisa de uma tabela de excecoes escrita em algum canto
 * do codigo - e e la que ela diverge do plano de contas no dia em que alguem
 * acrescenta um grupo.
 */
export const NATUREZAS = ["asset", "liability", "equity", "revenue", "expense"] as const;
export type NaturezaDaConta = (typeof NATUREZAS)[number];

export const LADOS = ["debit", "credit"] as const;
export type LadoDoLancamento = (typeof LADOS)[number];

/**
 * O lado que AUMENTA cada natureza.
 *
 * Ativo e despesa crescem no debito; passivo, patrimonio e receita, no credito.
 * E a convencao contabil, e nao uma escolha deste sistema - inverte-la faria
 * todo relatorio discordar de qualquer contador que olhasse.
 */
const LADO_NORMAL: Readonly<Record<NaturezaDaConta, LadoDoLancamento>> = Object.freeze({
  asset: "debit",
  expense: "debit",
  liability: "credit",
  equity: "credit",
  revenue: "credit",
});

export function ladoNormalDe(natureza: NaturezaDaConta): LadoDoLancamento {
  return LADO_NORMAL[natureza];
}

/**
 * As naturezas que compoem o RESULTADO (receita e despesa), e nao o patrimonio.
 *
 * A distincao decide o que zera na virada do exercicio: resultado zera, saldo
 * patrimonial atravessa. Guardar isto aqui evita a lista repetida em cada
 * relatorio.
 */
export function ehDeResultado(natureza: NaturezaDaConta): boolean {
  return natureza === "revenue" || natureza === "expense";
}

/** O lado oposto. Usado pelo estorno, que espelha cada linha. */
export function ladoOposto(lado: LadoDoLancamento): LadoDoLancamento {
  return lado === "debit" ? "credit" : "debit";
}

/**
 * O caminho materializado de uma conta filha.
 *
 * Prefixo com ponto FINAL - "1.01." e nao "1.01" - para que `LIKE '1.01.%'`
 * pegue a subarvore inteira e nada alem dela: sem o ponto, "1.010" entraria no
 * resultado de "1.01".
 */
export function caminhoDaConta(codigo: string, caminhoDoPai?: string | null): string {
  return `${caminhoDoPai ?? ""}${codigo}.`;
}

/** A conta e ancestral da outra - ou ela mesma? */
export function contemNaArvore(caminhoDoAncestral: string, caminho: string): boolean {
  return caminho.startsWith(caminhoDoAncestral);
}
