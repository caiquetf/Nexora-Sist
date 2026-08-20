/**
 * CPF e CNPJ.
 *
 * Dominio puro: sem banco, sem HTTP, sem framework. E a regra mais reusada do
 * modulo - entra no cadastro pela tela, pela API e pela importacao de CSV, e
 * nos tres o erro custa a mesma coisa: documento invalido so aparece meses
 * depois, quando a nota e recusada pela SEFAZ e ninguem lembra de onde aquele
 * cliente veio.
 *
 * ## CNPJ alfanumerico
 *
 * A partir de julho de 2026 o CNPJ passa a ter as doze primeiras posicoes
 * ALFANUMERICAS (IN RFB 2.229/2024). Os dois digitos verificadores continuam
 * numericos, e o calculo e o mesmo de sempre com uma unica mudanca: cada
 * caractere vale `codigo ASCII - 48`. Para '0'-'9' isso devolve o proprio
 * digito, entao um CNPJ antigo, todo numerico, passa pelo mesmo caminho sem
 * nenhum caso especial.
 *
 * Nao ha "modo novo" e "modo velho" aqui de proposito: uma base de cliente vai
 * ter os dois formatos convivendo por anos, e um sistema que precise saber de
 * antemao qual e qual erra justamente na virada.
 */

export type TipoDePessoa = "individual" | "company";

/** So o que vale como documento: digitos e letras maiusculas. */
export function normalizarDocumento(valor: string): string {
  return valor.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

/** O valor de um caractere no calculo do verificador. */
function peso(caractere: string): number {
  return caractere.charCodeAt(0) - 48;
}

/**
 * Digito verificador pelo modulo 11.
 *
 * Resto 0 ou 1 vira digito 0 - e a regra que a Receita usa nos dois documentos,
 * e a que faz `11 - resto` nunca produzir 10 ou 11, que nao caberiam numa
 * posicao so.
 */
function digitoModulo11(base: string, pesos: readonly number[]): number {
  const soma = pesos.reduce((total, p, i) => total + peso(base[i] ?? "0") * p, 0);
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

const PESOS_CPF_1 = [10, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const PESOS_CPF_2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const PESOS_CNPJ_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const PESOS_CNPJ_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;

/**
 * Todos os caracteres iguais.
 *
 * `00000000000` e `111.111.111-11` passam no modulo 11 e nao existem. Sao
 * tambem o que aparece quando alguem quer "so preencher o campo" - e um
 * cadastro cheio deles impede a deduplicacao por documento mais tarde.
 */
function todosIguais(valor: string): boolean {
  return valor.length > 0 && [...valor].every((c) => c === valor[0]);
}

export function validarCpf(valor: string): boolean {
  const limpo = normalizarDocumento(valor);
  if (!/^[0-9]{11}$/.test(limpo) || todosIguais(limpo)) return false;

  const dv1 = digitoModulo11(limpo.slice(0, 9), PESOS_CPF_1);
  const dv2 = digitoModulo11(limpo.slice(0, 10), PESOS_CPF_2);
  return limpo === `${limpo.slice(0, 9)}${dv1}${dv2}`;
}

export function validarCnpj(valor: string): boolean {
  const limpo = normalizarDocumento(valor);
  // Doze posicoes alfanumericas e dois verificadores SEMPRE numericos.
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(limpo) || todosIguais(limpo)) return false;

  const base = limpo.slice(0, 12);
  const dv1 = digitoModulo11(base, PESOS_CNPJ_1);
  const dv2 = digitoModulo11(`${base}${dv1}`, PESOS_CNPJ_2);
  return limpo === `${base}${dv1}${dv2}`;
}

/** O documento que o tipo de pessoa exige. */
export function validarDocumento(tipo: TipoDePessoa, valor: string): boolean {
  return tipo === "individual" ? validarCpf(valor) : validarCnpj(valor);
}

/**
 * Formatacao para leitura humana.
 *
 * O armazenamento e sempre sem pontuacao - e o que permite procurar por
 * "11222333" e achar, e o que faz o indice unico funcionar quando um veio
 * digitado com ponto e outro sem. A mascara e assunto de exibicao.
 */
export function formatarDocumento(valor: string): string {
  const limpo = normalizarDocumento(valor);
  if (/^[0-9]{11}$/.test(limpo)) {
    return limpo.replace(/^(.{3})(.{3})(.{3})(.{2})$/, "$1.$2.$3-$4");
  }
  if (/^[0-9A-Z]{14}$/.test(limpo)) {
    return limpo.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
  }
  return limpo;
}
