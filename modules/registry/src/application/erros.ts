/**
 * O erro que o PostgreSQL de fato mandou.
 *
 * O Drizzle embrulha a falha numa mensagem sobre a CONSULTA - "Failed query:
 * insert into ..." - e guarda o erro do driver em `cause`. Quem olhasse so a
 * mensagem de cima nunca veria "duplicate key", e a violacao de indice unico
 * chegaria ao operador como erro interno: um 500 no lugar de "ja existe um
 * produto com este codigo".
 *
 * Custou um caso de teste: a unica coisa que distinguia os dois era a mensagem
 * escondida uma camada abaixo.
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

/** A violacao de indice unico veio deste indice? */
export function violou(erro: unknown, indice: string): boolean {
  const texto = motivoDoBanco(erro);
  return /duplicate key|unique constraint/i.test(texto) && texto.includes(indice);
}

/** Qualquer violacao de unicidade. */
export function violouUnicidade(erro: unknown): boolean {
  return /duplicate key|unique constraint/i.test(motivoDoBanco(erro));
}
