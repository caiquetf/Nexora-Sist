/**
 * O erro que o PostgreSQL de fato mandou.
 *
 * O Drizzle embrulha a falha numa mensagem sobre a CONSULTA - "Failed query:
 * insert into ..." - e guarda o erro do driver em `cause`. Quem olhasse so a
 * mensagem de cima nunca veria o motivo, e a recusa de um gatilho ou de um
 * indice unico chegaria ao operador como erro interno: um 500 no lugar de
 * "ja existe" ou "saldo insuficiente".
 *
 * No kernel porque ja estava escrita duas vezes, identica, em Cadastros e em
 * Estoque - e Vendas precisaria da terceira.
 */
export function motivoDoBanco(erro: unknown): string {
  const partes: string[] = [];
  let atual: unknown = erro;
  // Cadeia, e nao so um nivel: o driver pode embrulhar de novo.
  while (atual instanceof Error) {
    partes.push(atual.message);
    atual = atual.cause;
  }
  return partes.join(" | ");
}

/** Qualquer violacao de indice unico. */
export function violouUnicidade(erro: unknown): boolean {
  return /duplicate key|unique constraint/i.test(motivoDoBanco(erro));
}
