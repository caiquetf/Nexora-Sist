import { apiFetch } from "./api";
import type { SessionTokens } from "./session";

/**
 * Renovacoes de sessao em andamento, pelo token de renovacao que as pediu.
 *
 * A API gira o token de renovacao a cada uso e trata o SEGUNDO uso do mesmo
 * token como roubo: derruba a familia inteira e a pessoa volta ao login. So que
 * quando o cracha de acesso vence, nunca chega um pedido so - a tela aberta
 * continua pedindo coisas em segundo plano, o menu pre-carrega paginas, duas
 * abas renovam juntas. Cada um chegava com o MESMO token antigo: o primeiro
 * renovava, os outros eram tomados por roubo, e o sistema "deslogava sozinho"
 * a cada quinze minutos de uso.
 *
 * Aqui, quem chega com um token que ja esta sendo (ou acabou de ser) trocado
 * recebe o MESMO par novo, sem ir a API de novo. Vale para a rota de renovacao
 * e para as Server Actions, porque as duas passam por esta funcao.
 *
 * A janela e curta de proposito: dentro dela, quem tiver o token antigo recebe
 * o par novo - e quem o tem e o proprio navegador, com os pedidos que ja tinham
 * saido. Fora dela, o reuso volta a ser o alarme de roubo que sempre foi.
 */
const renovacoes = new Map<string, Promise<SessionTokens | null>>();
const JANELA_MS = 30_000;

export function renovarSessao(refresh: string): Promise<SessionTokens | null> {
  const emCurso = renovacoes.get(refresh);
  if (emCurso) return emCurso;
  const nova = apiFetch<SessionTokens>("/auth/refresh", {
    method: "POST",
    body: { refreshToken: refresh },
  }).then(
    (r) => (r.ok ? r.data : null),
    () => null,
  );
  renovacoes.set(refresh, nova);
  // Um token de renovacao so vale uma vez: a chave nunca volta, e sair do mapa
  // depois da janela so libera memoria.
  setTimeout(() => renovacoes.delete(refresh), JANELA_MS).unref?.();
  return nova;
}
