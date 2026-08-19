import { cookies } from "next/headers";

/**
 * Sessao do navegador, em cookie `httpOnly`.
 *
 * O token nunca chega ao JavaScript da pagina: `httpOnly` impede que qualquer
 * script o leia, inclusive um injetado por XSS. E a diferenca pratica entre
 * "roubaram a sessao" e "nao conseguiram" quando uma falha de escape aparecer -
 * e alguma vai aparecer, em algum momento, em alguma tela.
 */

export const ACCESS_COOKIE = "nx_at";
export const REFRESH_COOKIE = "nx_rt";

export interface SessionTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresInSeconds: number;
}

/**
 * `Secure` decidido pelo PROTOCOLO da requisicao, e nao por `NODE_ENV`.
 *
 * Instalacao on-premise em rede local as vezes roda em http puro - e um cookie
 * `Secure` simplesmente NAO e gravado ali. O login pareceria funcionar e a
 * pessoa voltaria para a tela de entrada sem nenhuma mensagem, que e o pior
 * tipo de defeito para diagnosticar por telefone. Amarrar a `NODE_ENV`
 * produziria exatamente isso em producao numa LAN.
 */
function opcoes(seguro: boolean, maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: seguro,
    path: "/",
    maxAge,
  };
}

export async function gravarSessao(tokens: SessionTokens, seguro: boolean): Promise<void> {
  const jar = await cookies();
  jar.set(ACCESS_COOKIE, tokens.accessToken, opcoes(seguro, tokens.expiresInSeconds));
  // O refresh vive mais que o acesso de proposito: quando o de acesso vence, o
  // cookie some sozinho e a presenca do refresh e o sinal de que a sessao pode
  // ser renovada sem pedir a senha de novo.
  jar.set(REFRESH_COOKIE, tokens.refreshToken, opcoes(seguro, 30 * 86_400));
}

export async function limparSessao(): Promise<void> {
  const jar = await cookies();
  jar.delete(ACCESS_COOKIE);
  jar.delete(REFRESH_COOKIE);
}

export async function lerAcesso(): Promise<string | undefined> {
  return (await cookies()).get(ACCESS_COOKIE)?.value;
}

export async function lerRefresh(): Promise<string | undefined> {
  return (await cookies()).get(REFRESH_COOKIE)?.value;
}

/** A requisicao chegou por HTTPS? Considera o cabecalho do proxy reverso. */
export function ehSeguro(request: Request): boolean {
  const encaminhado = request.headers.get("x-forwarded-proto");
  if (encaminhado) return encaminhado.split(",")[0]!.trim() === "https";
  return new URL(request.url).protocol === "https:";
}

/**
 * Reduz um destino de retorno a um caminho INTERNO.
 *
 * Aceitar uma URL qualquer aqui seria um redirecionamento aberto: bastaria um
 * link `/session/refresh?next=https://...` para levar alguem ja autenticado a um
 * site alheio, com a aparencia de ter vindo do proprio sistema - que e
 * exatamente o que uma pagina de phishing precisa.
 *
 * Recusa URL absoluta, esquema (`javascript:`) e a barra dupla inicial:
 * `//exemplo.com` e uma URL relativa a protocolo, e o navegador a trata como
 * externa mesmo comecando com barra.
 */
export function caminhoInterno(valor: string | null | undefined): string {
  if (!valor) return "/";
  // `\\` e tratado como `/` por alguns navegadores em contexto de URL.
  const limpo = valor.replace(/\\/g, "/");
  if (!limpo.startsWith("/")) return "/";
  if (limpo.startsWith("//")) return "/";
  return limpo;
}
