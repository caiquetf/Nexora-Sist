/** Onde o layout encontra o nonce desta requisicao. */
export const CABECALHO_DO_NONCE = "x-nonce";

/**
 * A politica de conteudo (SECURITY.md 4).
 *
 * Script so com o NONCE desta requisicao - sem `unsafe-inline`. E o que faz
 * um script injetado por XSS nao rodar: ele nao tem como saber o nonce, que
 * nasce a cada requisicao. `strict-dynamic` deixa os scripts marcados
 * carregarem os pedacos do proprio Next sem listar arquivo por arquivo.
 *
 * Estilo aceita `unsafe-inline` de proposito: o React escreve `style=` em
 * atributo, e estilo nao executa codigo. O que importa e script.
 *
 * `connect-src`, `img-src` e `form-action` presos a origem sao a outra metade:
 * mesmo que algo rode, nao ha para onde mandar o que leu.
 *
 * Em desenvolvimento, o Next precisa de `eval` e de websocket para recarregar
 * a tela; nada disso existe na construcao de producao.
 */
export function politicaDeConteudo(nonce: string, desenvolvimento: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${desenvolvimento ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${desenvolvimento ? " ws:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Um nonce por requisicao: 128 bits, em base64. */
export function novoNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
