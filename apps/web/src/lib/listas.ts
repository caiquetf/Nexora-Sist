import type { ApiError } from "@nexora/contracts";
import type { ApiResult } from "./api";

/** Uma lista auxiliar que a tela pediu e nao recebeu. */
export interface FalhaDeLista {
  /** Como a tela chama a lista: "a lista de filiais". */
  readonly lista: string;
  readonly erro: ApiError;
}

/**
 * As listas que NAO vieram, com o motivo de cada uma.
 *
 * O padrao anterior era `resposta.ok ? resposta.data : []`: a falha virava
 * lista vazia, e a tela afirmava que o dado nao existe - "esta empresa ainda
 * nao tem filiais cadastradas" com a rede fora do ar. Pior do que mentir, a
 * lista vazia alimentava formulario: salvar o usuario sem filiais marcadas
 * apagava os vinculos dele, e sem vinculo nenhum a pessoa alcanca TODAS as
 * filiais da empresa (CLAUDE.md, defeito 3).
 *
 * `null` e a lista que a tela nem pediu (a edicao que nao se aplica), e nao
 * conta como falha.
 */
export function listasQueFalharam(
  listas: Readonly<Record<string, ApiResult<unknown> | null>>,
): FalhaDeLista[] {
  const falhas: FalhaDeLista[] = [];
  for (const [lista, resposta] of Object.entries(listas)) {
    if (resposta && !resposta.ok) falhas.push({ lista, erro: resposta.error });
  }
  return falhas;
}
