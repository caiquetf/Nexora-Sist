import { NextResponse } from "next/server";

/**
 * Redirecionamento com `Location` RELATIVO, de proposito.
 *
 * O servidor das telas escuta em 127.0.0.1 e, no celular, quem fala com ele e o
 * `tailscale serve`. Montar a URL absoluta a partir da requisicao (o que
 * `NextResponse.redirect(new URL(caminho, url.origin))` faz) produzia
 * `https://localhost:43100/entrar`: o Next reconstroi a origem pelo endereco em
 * que escuta, e nao pelo nome que o navegador usou. O celular era mandado para
 * ele mesmo e a tela de entrada nunca abria.
 *
 * Relativo, o navegador resolve contra o endereco que ELE usou - o da janela do
 * notebook, o do Tailscale, o de qualquer proxy -, sem o servidor precisar
 * saber qual e. `caminho` precisa ser interno: quem chama ja validou.
 */
export function redirecionarPara(caminho: string): NextResponse {
  if (!caminho.startsWith("/") || caminho.startsWith("//")) {
    throw new Error(`Redirecionamento so para caminho interno, e nao para "${caminho}".`);
  }
  return new NextResponse(null, { status: 307, headers: { Location: caminho } });
}

/** Nome de host com porta opcional: letras, digitos, ponto, hifen; ou IPv6 entre colchetes. */
const HOST_VALIDO = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;

/**
 * Redirecionamento do MIDDLEWARE, que nao aceita `Location` relativo (o Next
 * o reconstroi como URL e recusa sem base).
 *
 * A URL absoluta sai do `Host` que o navegador mandou - o `tailscale serve`
 * o preserva -, e nao de `request.nextUrl`. Com o servidor escutando em
 * 127.0.0.1, o Next monta `nextUrl` com "localhost" e o roteador interno com
 * "127.0.0.1"; como as duas origens nao batem, a URL de `nextUrl` escapava
 * inteira para o navegador, e o celular era mandado para ele mesmo. Com o host
 * do navegador, a origem difere das duas internas e o Next a entrega como esta.
 *
 * O `Host` vem do cliente, entao e validado; fora do formato, cai no relativo
 * de `request.nextUrl`, o comportamento de antes. Nao e redirecionamento
 * aberto: um navegador nao deixa pagina alheia escolher o `Host` da requisicao.
 */
export function redirecionarNoPortao(
  request: { readonly headers: Headers; readonly nextUrl: URL },
  caminho: string,
): NextResponse {
  if (!caminho.startsWith("/") || caminho.startsWith("//")) {
    throw new Error(`Redirecionamento so para caminho interno, e nao para "${caminho}".`);
  }
  const host = request.headers.get("host") ?? "";
  const protocolo = (request.headers.get("x-forwarded-proto") ?? "")
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  const origem = HOST_VALIDO.test(host)
    ? `${protocolo === "https" ? "https" : request.nextUrl.protocol.replace(":", "")}://${host}`
    : request.nextUrl.origin;
  return NextResponse.redirect(new URL(caminho, origem), 307);
}
