/**
 * As contas da folha do orcamento, puras, para o teste alcancar sem renderizar.
 */

/** Validade da proposta: sete dias a partir da emissao. */
export const DIAS_DE_VALIDADE = 7;

export function validadeDe(emitidoEm: string): Date {
  const data = new Date(emitidoEm);
  data.setDate(data.getDate() + DIAS_DE_VALIDADE);
  return data;
}

/**
 * O numero para o link do WhatsApp: so digitos, com o 55 do Brasil quando o
 * telefone veio so com DDD. Null quando nao da para confiar no numero - um
 * link para o numero errado mandaria o orcamento para um desconhecido.
 */
export function numeroDoWhatsApp(telefone: string | null): string | null {
  if (!telefone) return null;
  const digitos = telefone.replace(/[^0-9]/g, "");
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")) return digitos;
  return null;
}

/**
 * O valor no Pix ou no dinheiro, para a folha: o percentual sobre o total. E
 * ESTIMATIVA - o caixa respeita o teto de desconto de cada produto, e a folha
 * diz isso. Centavos inteiros, arredondados como o caixa (para baixo no
 * desconto, nunca a favor de prometer mais).
 */
export function totalComDescontoDePagamento(total: string, percentual: string): string {
  const centavos = Math.round(Number(total) * 100);
  const desconto = Math.floor((centavos * Number(percentual)) / 100);
  return ((centavos - desconto) / 100).toFixed(2);
}
