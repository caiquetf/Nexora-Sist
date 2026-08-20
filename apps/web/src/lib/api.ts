import { apiErrorSchema, type ApiError } from "@nexora/contracts";

/**
 * Cliente da API, do lado do SERVIDOR.
 *
 * O navegador nunca chama a API com um token na mao. O Next roda no servidor,
 * guarda o token num cookie `httpOnly` e faz esta chamada por dentro da rede
 * interna (ARCHITECTURE.md 3.1 e 6.2) - entao um XSS na interface nao encontra
 * credencial nenhuma para roubar, porque nao ha nenhuma no JavaScript.
 *
 * Isto NAO substitui a API como produto (briefing 17): integrador de PDV,
 * e-commerce e marketplace continua falando direto com ela, por Bearer, pelo
 * caminho `/api/` do Nginx. As duas portas existem para publicos diferentes -
 * uma para a sessao de um navegador, outra para um sistema que se autentica com
 * chave propria.
 */

const API_URL = process.env.API_INTERNAL_URL ?? "http://localhost:3001";

export type ApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly error: ApiError };

export interface ApiOptions {
  readonly method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  readonly body?: unknown;
  readonly token?: string | undefined;
  /** Cabecalhos extras. `Authorization` vem do `token`, nunca daqui. */
  readonly headers?: Record<string, string>;
}

/**
 * Envelope de erro para quando a resposta nem chega a ser uma resposta.
 *
 * Rede fora, API caida, JSON ilegivel: a interface precisa de um erro com a
 * mesma forma dos outros, senao cada ponto de chamada inventa o proprio
 * tratamento - e alguns esquecem.
 */
function erroDeTransporte(message: string): ApiError {
  return { code: "NETWORK", message, details: [], traceId: "sem-trace" };
}

/**
 * A resposta CRUA da API, sem interpretar o corpo.
 *
 * Existe para o que nao e JSON - hoje o CSV da auditoria, amanha qualquer
 * arquivo gerado pelo servidor. Repassar o corpo sem ler evita carregar na
 * memoria do Next uma exportacao que pode ter centenas de milhares de linhas.
 *
 * Quem chama trata o status: aqui nao ha envelope de erro para validar.
 */
export async function apiRequest(path: string, options: ApiOptions = {}): Promise<Response> {
  const { method = "GET", body, token, headers = {} } = options;
  try {
    return await pedir(path, method, body, token, headers);
  } catch {
    // Rede fora, API caida, DNS: quem chama recebe uma resposta com `ok:
    // false` em vez de uma excecao. Sem isto, a rota de exportacao estourava
    // no meio do handler - e o tratamento que ela ja tinha para o caso era
    // codigo morto, porque a excecao nunca chegava la.
    return new Response(null, { status: 502, statusText: "Bad Gateway" });
  }
}

function pedir(
  path: string,
  method: string,
  body: unknown,
  token: string | undefined,
  headers: Record<string, string>,
): Promise<Response> {
  return fetch(`${API_URL}/api/v1${path}`, {
    method,
    headers: {
      ...headers,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
  });
}

export async function apiFetch<T>(path: string, options: ApiOptions = {}): Promise<ApiResult<T>> {
  const { method = "GET", body, token, headers = {} } = options;

  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/v1${path}`, {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      // Nunca cache: toda resposta daqui depende de quem esta autenticado, e
      // uma resposta cacheada seria a de outra pessoa.
      cache: "no-store",
    });
  } catch (error) {
    return {
      ok: false,
      status: 0,
      error: erroDeTransporte(
        error instanceof Error
          ? `Nao foi possivel falar com a API: ${error.message}`
          : "Falha de rede.",
      ),
    };
  }

  if (response.status === 204) return { ok: true, data: undefined as T };

  const texto = await response.text();
  let corpo: unknown;
  try {
    corpo = texto.length > 0 ? JSON.parse(texto) : null;
  } catch {
    return {
      ok: false,
      status: response.status,
      error: erroDeTransporte("A API respondeu num formato inesperado."),
    };
  }

  if (response.ok) return { ok: true, data: corpo as T };

  // O envelope da API e validado com o MESMO schema que ela usa para produzi-lo.
  // Uma divergencia aparece aqui, e nao como `undefined` na tela.
  const parsed = apiErrorSchema.safeParse(corpo);
  return {
    ok: false,
    status: response.status,
    error: parsed.success
      ? parsed.data
      : erroDeTransporte(`A API respondeu ${response.status} sem envelope de erro.`),
  };
}
