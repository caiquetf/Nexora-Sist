import type { NextResponse } from "next/server";
import { redirecionarPara } from "../../../lib/redirecionar";
import { renovarSessao } from "../../../lib/renovar";
import {
  caminhoInterno,
  ehSeguro,
  gravarSessao,
  lerRefresh,
  limparSessao,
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
    return redirecionarPara("/entrar");
  }

  // Os pedidos que chegam juntos com o mesmo token compartilham UMA troca
  // (lib/renovar.ts): trocar uma vez por pedido derrubava a sessao.
  const novos = await renovarSessao(refresh);

  if (!novos) {
    // Renovacao recusada e sessao encerrada - inclusive quando a familia foi
    // revogada por deteccao de reuso. Limpar aqui evita a pessoa ficar num laco
    // de redirecionamento com um cookie que nao vale mais.
    await limparSessao();
    return redirecionarPara("/entrar");
  }

  await gravarSessao(novos, ehSeguro(request));
  return redirecionarPara(destino);
}
