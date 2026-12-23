import { cookies, headers } from "next/headers";
import { apiFetch, apiRequest, type ApiOptions } from "./api";
import { gravarSessao, lerAcesso, lerRefresh, type SessionTokens } from "./session";
import type { EstadoDeFormulario } from "./formulario";

export { ESTADO_INICIAL, TRACE_LOCAL, type EstadoDeFormulario } from "./formulario";

/**
 * Chama a API em nome de quem esta na sessao.
 *
 * O token sai do cookie `httpOnly` aqui, no servidor. Nenhuma Server Action
 * recebe token do cliente - se recebesse, ele teria de existir no JavaScript da
 * pagina, que e exatamente o que a arquitetura evita.
 */
export async function chamarApi<T>(
  path: string,
  options: Omit<ApiOptions, "token"> = {},
): ReturnType<typeof apiFetch<T>> {
  const token = await tokenDaSessao();
  return apiFetch<T>(path, { ...options, token });
}

/**
 * Renovacoes em andamento, pelo token de renovacao que as pediu.
 *
 * Uma acao pode chamar a API varias vezes em paralelo. Renovar uma vez por
 * chamada mandaria o MESMO token de renovacao duas vezes - e a API trata isso
 * como roubo de sessao e derruba a familia inteira. A segunda chamada espera a
 * primeira. Um token de renovacao so vale uma vez, entao a chave nunca volta.
 */
const renovacoes = new Map<string, Promise<SessionTokens | null>>();

/**
 * O token de acesso, renovado aqui mesmo quando so restou o de renovacao.
 *
 * O cracha de acesso vence em minutos. Quem passava mais que isso numa tela e
 * clicava em salvar tinha a Server Action desviada pelo portao para
 * `/session/refresh` - um POST redirecionado para uma rota de GET -, e a tela
 * caia em "Application error" com o que tinha sido digitado. O portao agora
 * deixa a acao passar, e a renovacao acontece aqui, onde se pode gravar cookie.
 *
 * So renova onde da para GRAVAR o par novo (Server Action, rota). Na
 * renderizacao o cookie nao pode ser escrito: renovar ali gastaria o token de
 * renovacao sem guardar o novo, e o proximo uso seria tomado por reuso - a
 * sessao cairia. Na renderizacao quem renova continua sendo o portao.
 */
async function tokenDaSessao(): Promise<string | undefined> {
  const acesso = await lerAcesso();
  if (acesso) return acesso;
  const refresh = await lerRefresh();
  if (!refresh || !(await podeGravarCookie())) return undefined;

  let emCurso = renovacoes.get(refresh);
  if (!emCurso) {
    emCurso = apiFetch<SessionTokens>("/auth/refresh", {
      method: "POST",
      body: { refreshToken: refresh },
    }).then((r) => (r.ok ? r.data : null));
    renovacoes.set(refresh, emCurso);
    setTimeout(() => renovacoes.delete(refresh), 60_000).unref?.();
  }
  const novos = await emCurso;
  if (!novos) return undefined;
  await gravarSessao(novos, await requisicaoSegura());
  return novos.accessToken;
}

/** Escrever cookie so e permitido em Server Action e rota; na renderizacao, lanca. */
async function podeGravarCookie(): Promise<boolean> {
  try {
    (await cookies()).set("nx_probe", "", { maxAge: 0, path: "/" });
    return true;
  } catch {
    return false;
  }
}

/** Como `ehSeguro`, para quem nao tem o `Request` na mao: cabecalho do proxy, ou a origem. */
async function requisicaoSegura(): Promise<boolean> {
  const h = await headers();
  const encaminhado = h.get("x-forwarded-proto");
  if (encaminhado) return encaminhado.split(",")[0]!.trim() === "https";
  return (h.get("origin") ?? "").startsWith("https:");
}

/** A mesma chamada, sem interpretar o corpo: arquivo gerado pelo servidor. */
export async function pedirApi(
  path: string,
  options: Omit<ApiOptions, "token"> = {},
): Promise<Response> {
  const token = await tokenDaSessao();
  return apiRequest(path, { ...options, token });
}

/** Traduz uma falha da API para o que o formulario mostra. */
export function falha(erro: {
  readonly code: string;
  readonly message: string;
  readonly details: readonly { field: string; message: string }[];
  readonly traceId: string;
}): EstadoDeFormulario {
  const campos: Record<string, string> = {};
  for (const d of erro.details) {
    // O primeiro erro de cada campo basta: listar tres mensagens no mesmo campo
    // faz a pessoa corrigir uma e continuar vendo vermelho.
    campos[d.field] ??= d.message;
  }
  return {
    ok: false,
    mensagem: erro.message,
    ...(Object.keys(campos).length > 0 ? { campos } : {}),
    traceId: erro.traceId,
  };
}
