/**
 * O teto de desconto como o formulario o manda: o tipo escolhido leva o valor,
 * o outro vai VAZIO. Vazio, e nao ausente: e o vazio que limpa o teto anterior
 * - com o campo omitido, trocar de "R$ 15" para "10%" deixaria os dois.
 */
export function tetoDoFormulario(dados: FormData): {
  maxDiscountPercent: string;
  maxDiscountAmount: string;
} {
  const ler = (campo: string) => {
    const v = dados.get(campo);
    return typeof v === "string" ? v.trim() : "";
  };
  const tipo = ler("maxDiscountKind");
  const valor = ler("maxDiscountValue");
  return {
    maxDiscountPercent: tipo === "percent" ? valor : "",
    maxDiscountAmount: tipo === "amount" ? valor : "",
  };
}
