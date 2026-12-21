// No kernel desde que Vendas precisou da terceira copia.
import { motivoDoBanco, violouUnicidade } from "@nexora/core";

export { motivoDoBanco, violouUnicidade };

/** A violacao de indice unico veio deste indice? */
export function violou(erro: unknown, indice: string): boolean {
  const texto = motivoDoBanco(erro);
  return /duplicate key|unique constraint/i.test(texto) && texto.includes(indice);
}
