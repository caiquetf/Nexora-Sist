/**
 * Conversao entre unidades de um produto.
 *
 * Por PRODUTO, e nao global: "caixa" nao tem quantidade fixa - a caixa de
 * refrigerante tem 12 e a de cerveja tem 24. Uma tabela global acertaria o
 * metro e o centimetro e erraria justamente o caso que aparece todo dia no
 * balcao.
 *
 * O fator diz quantas unidades BASE cabem em uma da alternativa. Caixa de doze:
 * fator 12, e vender 2 caixas baixa 24 do estoque.
 */

/**
 * Quantas casas decimais a unidade aceita.
 *
 * Peca vendida em "UN" nao tem meia peca; carne vendida em "KG" tem tres casas.
 * Sem esta regra, 0,5 peca entra no estoque numa importacao e a contagem nunca
 * mais fecha - e ninguem descobre de onde veio.
 */
export function quantidadeCabeNaUnidade(quantidade: string, casas: number): boolean {
  if (!/^-?\d+(\.\d+)?$/.test(quantidade)) return false;
  const decimais = quantidade.split(".")[1] ?? "";
  // Zeros a direita nao contam: "2.500" em KG com 3 casas e o mesmo que "2.5".
  return decimais.replace(/0+$/, "").length <= casas;
}

/**
 * Converte para a unidade base.
 *
 * Em string e com aritmetica inteira sobre o decimal, e nao em `number`: o
 * fator pode ter dez casas, e `0.1 * 3` em ponto flutuante nao e `0.3`. Num ERP
 * essa diferenca vira estoque que nao fecha por um milesimo - e alguem passa um
 * dia procurando.
 */
export function paraUnidadeBase(quantidade: string, fator: string): string {
  return multiplicarDecimal(quantidade, fator);
}

/** O caminho de volta: da base para a alternativa. */
export function daUnidadeBase(quantidade: string, fator: string, casas = 6): string {
  return dividirDecimal(quantidade, fator, casas);
}

function partes(valor: string): { sinal: bigint; digitos: bigint; escala: number } {
  const negativo = valor.startsWith("-");
  const limpo = negativo ? valor.slice(1) : valor;
  const [inteira = "0", decimal = ""] = limpo.split(".");
  return {
    sinal: negativo ? -1n : 1n,
    digitos: BigInt(`${inteira}${decimal}` || "0"),
    escala: decimal.length,
  };
}

function montar(digitos: bigint, escala: number): string {
  const negativo = digitos < 0n;
  const texto = (negativo ? -digitos : digitos).toString().padStart(escala + 1, "0");
  const inteira = texto.slice(0, texto.length - escala) || "0";
  const decimal = escala > 0 ? texto.slice(texto.length - escala) : "";
  const semZeros = decimal.replace(/0+$/, "");
  return `${negativo ? "-" : ""}${inteira}${semZeros ? `.${semZeros}` : ""}`;
}

function multiplicarDecimal(a: string, b: string): string {
  const x = partes(a);
  const y = partes(b);
  return montar(x.sinal * y.sinal * x.digitos * y.digitos, x.escala + y.escala);
}

function dividirDecimal(a: string, b: string, casas: number): string {
  const x = partes(a);
  const y = partes(b);
  if (y.digitos === 0n) throw new RangeError("fator de conversao zero: divisao impossivel");

  // Escala antes de dividir para nao perder as casas pedidas, e uma a mais para
  // arredondar em vez de truncar - truncar sempre para baixo faria a conversao
  // perder um milesimo por linha, e mil linhas depois o estoque nao fecha.
  //
  // A escala pode dar NEGATIVA: quando a quantidade ja tem mais casas do que o
  // resultado pede, e o valor precisa ENCOLHER dez vezes por casa sobrando.
  // `Math.max(0, ...)` sozinho jogava esse expoente fora e devolvia o resultado
  // multiplicado por dez - `daUnidadeBase("0.12345678", "2", 6)` dava
  // `0.617284` no lugar de `0.061728`. Por isso o expoente negativo vai para o
  // DENOMINADOR, em vez de sumir.
  const escalaExtra = casas + 1 + y.escala - x.escala;
  const numerador = x.digitos * 10n ** BigInt(Math.max(0, escalaExtra));
  const denominador = y.digitos * 10n ** BigInt(Math.max(0, -escalaExtra));
  const bruto = numerador / denominador;
  const arredondado = (bruto + 5n) / 10n;
  return montar(x.sinal * y.sinal * arredondado, casas);
}
