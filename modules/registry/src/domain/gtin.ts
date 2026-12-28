/**
 * Codigo de barras (GTIN).
 *
 * GTIN-8, 12, 13 e 14 - o que a balanca, o leitor do balcao e a nota chamam de
 * EAN, UPC e DUN. Todos usam o mesmo digito verificador, entao ha uma regra so.
 *
 * Vale a pena conferir porque o codigo de barras errado nao aparece no
 * cadastro: aparece meses depois, no balcao, quando o leitor bipa e nao acha
 * nada - com o cliente na frente e a fila atras.
 */

/** Sem espaco nem hifen: e assim que o leitor entrega e que a nota espera. */
export function normalizarGtin(valor: string): string {
  return valor.replace(/[^0-9]/g, "");
}

const TAMANHOS = new Set([8, 12, 13, 14]);

/**
 * Digito verificador do GTIN.
 *
 * Pesos 3 e 1 alternados, da DIREITA para a esquerda a partir do digito
 * anterior ao verificador. Alternar a partir da esquerda funciona para o
 * GTIN-13 e erra para o de 12 e o de 14, porque o comprimento e par num caso e
 * impar no outro - e o erro so aparece nesses dois.
 */
function digitoVerificador(base: string): number {
  let soma = 0;
  for (let i = 0; i < base.length; i += 1) {
    const digito = base.charCodeAt(base.length - 1 - i) - 48;
    soma += digito * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (soma % 10)) % 10;
}

export function validarGtin(valor: string): boolean {
  const limpo = normalizarGtin(valor);
  if (!TAMANHOS.has(limpo.length)) return false;
  // Um codigo todo de zeros passa no verificador e nao existe.
  if (/^0+$/.test(limpo)) return false;

  const base = limpo.slice(0, -1);
  const informado = limpo.charCodeAt(limpo.length - 1) - 48;
  return digitoVerificador(base) === informado;
}

/**
 * Codigo interno da loja.
 *
 * O prefixo 2 e reservado pelo padrao para uso interno - e o que a balanca do
 * hortifruti imprime. Ele NAO e um GTIN registrado, e por isso nao pode ir para
 * a nota como se fosse: quem valida precisa saber a diferenca para avisar em
 * vez de recusar.
 */
export function ehCodigoInterno(valor: string): boolean {
  const limpo = normalizarGtin(valor);
  return limpo.length === 13 && limpo.startsWith("2");
}

/** O maior numero que cabe nos 11 digitos do meio do codigo da loja. */
export const MAIOR_NUMERO_DA_LOJA = 99_999_999_999;

/**
 * O codigo de barras que a loja gera para o proprio produto: "1", o numero do
 * produto em 11 digitos e o verificador do EAN-13 - `1000000025156` e o produto
 * 2515. E o padrao do Venda Plus, e e por isso que vale aqui: as etiquetas ja
 * coladas na prateleira seguem bipando, e o produto importado continua com o
 * mesmo numero.
 *
 * O GS1 reserva para uso interno o prefixo "2" (`ehCodigoInterno`), e nao o
 * "1". Fica o "1" porque e o que a loja ja usa em milhares de etiquetas; um
 * EAN de fabrica identico a um destes e improvavel, e o cadastro recusa
 * codigo repetido do mesmo jeito.
 */
export function codigoDeBarrasDaLoja(numero: number): string {
  if (!Number.isSafeInteger(numero) || numero < 1 || numero > MAIOR_NUMERO_DA_LOJA) {
    throw new RangeError(`numero de produto fora da faixa: ${numero}`);
  }
  const base = `1${String(numero).padStart(11, "0")}`;
  return `${base}${digitoVerificador(base)}`;
}

/** O numero do produto dentro de um codigo da loja, ou null se nao for um. */
export function numeroDoCodigoDaLoja(codigo: string): number | null {
  if (!/^1\d{12}$/.test(codigo) || !validarGtin(codigo)) return null;
  return Number(codigo.slice(1, 12));
}
