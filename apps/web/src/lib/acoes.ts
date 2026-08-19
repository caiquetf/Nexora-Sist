import { apiFetch, apiRequest, type ApiOptions } from "./api";
import { lerAcesso } from "./session";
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
  const token = await lerAcesso();
  return apiFetch<T>(path, { ...options, token });
}

/** A mesma chamada, sem interpretar o corpo: arquivo gerado pelo servidor. */
export async function pedirApi(
  path: string,
  options: Omit<ApiOptions, "token"> = {},
): Promise<Response> {
  const token = await lerAcesso();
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
