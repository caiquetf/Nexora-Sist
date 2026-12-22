/**
 * A quantidade cabe nas casas decimais da unidade?
 *
 * Peca vendida em "UN" nao tem meia peca. Conferido no PDV ANTES de a venda (ou
 * a troca) existir: o Estoque tambem recusa, mas ai o documento ja teria sido
 * criado e o balcao ficaria com ele sem a baixa ou sem a entrada.
 *
 * Em `domain/` porque a venda e a troca precisam da MESMA regra: duas copias
 * divergiriam no dia em que uma delas fosse corrigida.
 */
export function cabeNaUnidade(quantidade: string, casas: number): boolean {
  const decimais = quantidade.includes(".") ? (quantidade.split(".")[1] ?? "") : "";
  return decimais.replace(/0+$/, "").length <= casas;
}
