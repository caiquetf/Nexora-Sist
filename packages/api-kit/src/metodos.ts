/**
 * OS METODOS QUE MUDAM ESTADO, num lugar so.
 *
 * Estava declarado dentro do `license.guard.ts`, que e o guard que promete no
 * proprio comentario tornar impossivel negar uma leitura. A promessa valia ali
 * e nao valia no `auth.guard.ts`, que decide o gate de MODULO e nao conhecia a
 * distincao - entao o gate comercial negava `GET` de todo controller de modulo
 * quando a licenca falhava, exatamente o que a regra 1 do produto proibe.
 *
 * Aqui em cima porque a regra e do produto, e nao de um guard: qualquer gate
 * que dependa de licenca consulta esta lista antes de negar.
 */
export const METODOS_DE_ESCRITA: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** `true` quando a requisicao apenas LE. Leitura nunca depende de licenca. */
export function apenasLeitura(metodo: string): boolean {
  return !METODOS_DE_ESCRITA.has(metodo.toUpperCase());
}
