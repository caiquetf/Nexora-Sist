import { NextResponse, type NextRequest } from "next/server";
import { CABECALHO_DO_NONCE, novoNonce, politicaDeConteudo } from "./lib/politica";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "./lib/session";

/**
 * Portao de autenticacao - e a politica de conteudo de toda tela.
 *
 * As duas coisas moram aqui porque as duas precisam acontecer ANTES da
 * renderizacao: o nonce da politica tem de existir quando o Next escreve os
 * proprios scripts, e o portao tem de decidir antes de a tela ser montada.
 *
 * O portao vive no middleware, e nao em cada pagina, por duas razoes praticas:
 *
 * 1. E o unico lugar que conhece o CAMINHO pedido antes da renderizacao. Um
 *    componente de servidor nao sabe em que rota esta, e sem isso a renovacao
 *    devolveria todo mundo para a raiz - perder o que a pessoa estava fazendo a
 *    cada quinze minutos e o tipo de detalhe que faz um sistema parecer hostil.
 * 2. Pagina protegida nova nasce protegida. Depender de cada tela lembrar de
 *    verificar e depender de ninguem esquecer.
 *
 * A verificacao aqui e de PRESENCA de cookie, nao de validade - validade quem
 * decide e a API, a cada requisicao, lendo o banco. Este portao evita a ida ate
 * a tela para descobrir que nao ha sessao; ele nao autoriza nada.
 */
export function middleware(request: NextRequest): NextResponse {
  const nonce = novoNonce();
  const politica = politicaDeConteudo(nonce, process.env.NODE_ENV !== "production");

  const url = request.nextUrl;
  if (!ehPublica(url.pathname) && !request.cookies.get(ACCESS_COOKIE)) {
    return portaoDeSessao(request);
  }

  // O nonce viaja num cabecalho da REQUISICAO: e dele que o layout le para
  // marcar o script do tema, e e do `Content-Security-Policy` da requisicao
  // que o Next extrai o nonce para marcar os proprios scripts.
  const cabecalhos = new Headers(request.headers);
  cabecalhos.set(CABECALHO_DO_NONCE, nonce);
  cabecalhos.set("Content-Security-Policy", politica);
  const resposta = NextResponse.next({ request: { headers: cabecalhos } });
  resposta.headers.set("Content-Security-Policy", politica);
  return resposta;
}

function portaoDeSessao(request: NextRequest): NextResponse {
  const url = request.nextUrl;
  const renovacao = request.cookies.get(REFRESH_COOKIE);

  // O cookie de acesso vence e some sozinho: a validade dele e a do token. A
  // presenca do de renovacao e o sinal de que a sessao continua viva e so
  // precisa de um par novo.
  if (renovacao) {
    const destino = new URL("/session/refresh", url.origin);
    destino.searchParams.set("next", `${url.pathname}${url.search}`);
    return NextResponse.redirect(destino);
  }

  const entrada = new URL("/entrar", url.origin);
  // Guarda para onde a pessoa ia, para leva-la ate la depois de entrar.
  if (url.pathname !== "/") entrada.searchParams.set("next", `${url.pathname}${url.search}`);
  return NextResponse.redirect(entrada);
}

/**
 * O que NAO exige sessao.
 *
 * A tela de entrada, a de instalacao e as rotas de sessao ficam de fora por
 * definicao - exigir sessao para entrar seria um laco, e a instalacao existe
 * justamente antes de haver qualquer conta. Elas passam por este middleware
 * mesmo assim: a tela de entrada e onde a senha e digitada, e e a que MAIS
 * precisa da politica de conteudo.
 */
function ehPublica(caminho: string): boolean {
  return /^\/(entrar|instalacao|session)(\/|$)/.test(caminho);
}

/**
 * Por onde o middleware passa.
 *
 * So os arquivos estaticos ficam de fora: nao ha nada a proteger neles, e
 * passar por aqui custaria uma verificacao por arquivo. Todo o resto passa -
 * inclusive as telas publicas, que recebem a politica de conteudo e nao o
 * portao de sessao.
 */
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|woff2)$).*)"],
};
