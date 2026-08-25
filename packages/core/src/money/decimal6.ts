/**
 * Aritmetica decimal na ESCALA DO BANCO, em inteiro.
 *
 * Todo valor monetario e toda quantidade deste sistema vivem em
 * `numeric(18,6)` e atravessam a aplicacao como `string`. Somar ou multiplicar
 * esses valores em `number` os passa por ponto flutuante binario, onde
 * `0.1 + 0.2` nao e `0.3` - e num ERP essa diferenca vira o centavo que nao
 * fecha com a nota, o tipo de divergencia que ninguem consegue explicar para o
 * cliente.
 *
 * Por que no kernel, e nao em cada modulo: estas funcoes ja tinham sido
 * escritas DUAS vezes, identicas, em `sales/domain/totais.ts` e em
 * `finance/domain/lancamento.ts`, com semanas de distancia. Uma terceira copia
 * em Compras seria a garantia de que uma delas divergiria das outras algum dia,
 * e a divergencia apareceria como um total que nao bate - sem erro nenhum.
 * Aritmetica de escala nao cita conceito de negocio para ser explicada, que e o
 * teste de fronteira do kernel (ARCHITECTURE.md 4.1).
 *
 * Por que nao `decimal.js`, que o kernel ja tem: `money.ts` arredonda pela
 * MOEDA (duas casas em BRL), e aqui o que importa e espelhar o banco
 * exatamente. Uma soma arredondada a duas casas passaria por uma conferencia
 * amigavel e morreria no COMMIT com uma diferenca de 0,000001.
 */

/** Seis casas: a mesma escala de `numeric(18,6)`, e a mesma de todo o sistema. */
export const ESCALA_DO_BANCO = 6;

const FATOR = 10n ** BigInt(ESCALA_DO_BANCO);
const FORMATO = /^-?\d+(\.\d+)?$/;

/**
 * `"12.34"` para `12340000n`.
 *
 * Recusa o que nao for decimal em vez de devolver `NaN`: `Number("abc")` e
 * `NaN`, e `NaN` atravessa toda comparacao sem reclamar - `NaN < 1` e falso,
 * como `NaN > 1` -, entao um campo corrompido viraria zero em silencio no meio
 * de um total (CLAUDE.md, armadilhas de JavaScript).
 *
 * Trunca alem da sexta casa, e nao arredonda: o banco tambem trunca na
 * conversao para `numeric(18,6)`, e arredondar aqui faria a aplicacao e o banco
 * discordarem no ultimo digito.
 */
export function paraInteiro(valor: string): bigint {
  const limpo = (valor ?? "0").trim() || "0";
  if (!FORMATO.test(limpo)) throw new RangeError(`valor decimal invalido: "${valor}"`);
  const negativo = limpo.startsWith("-");
  const semSinal = negativo ? limpo.slice(1) : limpo;
  const [inteira = "0", decimal = ""] = semSinal.split(".");
  const bruto = BigInt(
    `${inteira}${decimal.slice(0, ESCALA_DO_BANCO).padEnd(ESCALA_DO_BANCO, "0")}`,
  );
  return negativo ? -bruto : bruto;
}

/** `12340000n` para `"12.340000"`, sempre com as seis casas. */
export function paraTexto(valor: bigint): string {
  const negativo = valor < 0n;
  const digitos = (negativo ? -valor : valor).toString().padStart(ESCALA_DO_BANCO + 1, "0");
  const inteira = digitos.slice(0, digitos.length - ESCALA_DO_BANCO);
  return `${negativo ? "-" : ""}${inteira}.${digitos.slice(digitos.length - ESCALA_DO_BANCO)}`;
}

/** Soma decimais sem passar por ponto flutuante. */
export function somarDecimais(valores: readonly string[]): string {
  return paraTexto(valores.reduce((total, valor) => total + paraInteiro(valor), 0n));
}

/**
 * `a * b` mantendo a escala.
 *
 * Duas escalas multiplicadas dao o dobro da escala; volta para uma. Trunca em
 * direcao a ZERO, e nao para baixo: `-1n / 2n` em BigInt ja e `0n`, e um
 * truncamento assimetrico faria o mesmo calculo dar resultados diferentes
 * conforme o sinal.
 */
export function multiplicarDecimais(a: string, b: string): string {
  return paraTexto((paraInteiro(a) * paraInteiro(b)) / FATOR);
}

/**
 * `total / quantidade` na escala do banco, truncado.
 *
 * Lanca em quantidade zero em vez de devolver zero: nao existe valor unitario
 * sem quantidade, e um zero silencioso viraria um custo de aquisicao zerado
 * que so aparece meses depois, no relatorio de margem.
 */
export function dividirDecimais(total: string, quantidade: string): string {
  const divisor = paraInteiro(quantidade);
  if (divisor === 0n) throw new RangeError("divisão por quantidade zero");
  return paraTexto((paraInteiro(total) * FATOR) / divisor);
}
