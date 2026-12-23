import { NextResponse, type NextRequest } from "next/server";
import { redirecionarNoPortao } from "./lib/redirecionar";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "./lib/session";

/**
 * Portao de autenticacao.
 *
 * Vive no middleware, e nao em cada pagina, por duas razoes praticas:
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
  const acesso = request.cookies.get(ACCESS_COOKIE);
  if (acesso) return NextResponse.next();

  // Server Action nao e redirecionada: o POST desviado para /session/refresh
  // derrubava a tela em "Application error" com o formulario preenchido. Ela
  // passa, renova a sessao no servidor (`chamarApi`) e, sem sessao nenhuma,
  // recebe a recusa da API como qualquer outro erro do formulario.
  if (request.headers.get("next-action")) return NextResponse.next();

  const url = request.nextUrl;
  const renovacao = request.cookies.get(REFRESH_COOKIE);

  // O cookie de acesso vence e some sozinho: a validade dele e a do token. A
  // presenca do de renovacao e o sinal de que a sessao continua viva e so
  // precisa de um par novo.
  if (renovacao) {
    const destino = new URLSearchParams({ next: `${url.pathname}${url.search}` });
    return redirecionarNoPortao(request, `/session/refresh?${destino.toString()}`);
  }

  // Guarda para onde a pessoa ia, para leva-la ate la depois de entrar.
  if (url.pathname === "/") return redirecionarNoPortao(request, "/entrar");
  const entrada = new URLSearchParams({ next: `${url.pathname}${url.search}` });
  return redirecionarNoPortao(request, `/entrar?${entrada.toString()}`);
}

/**
 * O que o portao NAO cobre.
 *
 * A tela de entrada, a de instalacao e as rotas de sessao ficam de fora por
 * definicao - exigir sessao para entrar seria um laco, e a instalacao existe
 * justamente antes de haver qualquer conta. Recursos estaticos ficam de fora porque nao
 * ha nada a proteger neles e passar por aqui custaria uma verificacao por
 * arquivo.
 */
export const config = {
  matcher: [
    "/((?!entrar|instalacao|session|_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:svg|png|woff2)$).*)",
  ],
};
