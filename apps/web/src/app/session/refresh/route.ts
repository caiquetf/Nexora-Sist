import { NextResponse } from "next/server";
import { apiFetch } from "../../../lib/api";
import {
  caminhoInterno,
  ehSeguro,
  gravarSessao,
  lerRefresh,
  limparSessao,
  type SessionTokens,
} from "../../../lib/session";

/**
 * Renovacao.
 *
 * Existe como ROTA, e nao como parte da renderizacao, por uma limitacao real do
 * Next: um componente de servidor nao pode gravar cookie durante a renderizacao.
 * Entao o fluxo e: o cookie de acesso vence e some sozinho (a validade dele e a
 * do token); a proxima navegacao encontra so o de renovacao e vem para ca; daqui
 * a pessoa volta para onde estava, ja com a sessao renovada.
 *
 * `next` e validado como caminho INTERNO. Aceitar uma URL qualquer aqui seria um
 * redirecionamento aberto: bastaria um link `/session/refresh?next=https://...`
 * para levar alguem autenticado a um site alheio, com a aparencia de ter vindo
 * do proprio sistema.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const destino = caminhoInterno(url.searchParams.get("next"));

  const refresh = await lerRefresh();
  if (!refresh) {
    await limparSessao();
    return NextResponse.redirect(new URL("/entrar", url.origin));
  }

  const resultado = await apiFetch<SessionTokens>("/auth/refresh", {
    method: "POST",
    body: { refreshToken: refresh },
  });

  if (!resultado.ok) {
    // Renovacao recusada e sessao encerrada - inclusive quando a familia foi
    // revogada por deteccao de reuso. Limpar aqui evita a pessoa ficar num laco
    // de redirecionamento com um cookie que nao vale mais.
    await limparSessao();
    return NextResponse.redirect(new URL("/entrar", url.origin));
  }

  await gravarSessao(resultado.data, ehSeguro(request));
  return NextResponse.redirect(new URL(destino, url.origin));
}
