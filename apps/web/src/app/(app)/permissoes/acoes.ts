"use server";

import { revalidatePath } from "next/cache";
import { ROLE_VALUES, updatePermissionsSchema, type RoleValue } from "@nexora/contracts";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Grava a matriz de permissoes.
 *
 * A rota e `PUT` e substitui a matriz inteira, entao o que NAO for enviado
 * volta ao padrao do catalogo. Duas consequencias que moldam esta funcao:
 *
 * 1. Todas as chaves editaveis viajam no formulario, mesmo as sem nenhum papel
 *    marcado - senao "ninguem tem esta permissao" seria indistinguivel de
 *    "esta chave nao estava na tela".
 * 2. So sao ENVIADAS as chaves que diferem do padrao. Enviar tambem as iguais
 *    marcaria a empresa inteira como personalizada e congelaria os padroes:
 *    quando uma versao futura mudasse o padrao de uma permissao, esta
 *    instalacao continuaria com o antigo sem ninguem ter decidido isso.
 */
export async function gravarMatriz(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const chaves = dados.getAll("chave").filter((v): v is string => typeof v === "string");
  const grants: Record<string, RoleValue[]> = {};

  for (const chave of chaves) {
    const marcados = dados
      .getAll(`papeis:${chave}`)
      .filter((v): v is string => typeof v === "string")
      .filter((v): v is RoleValue => (ROLE_VALUES as readonly string[]).includes(v));

    // Ordem do catalogo, e nao a de chegada do formulario: a comparacao com o
    // padrao precisa ser estavel, e a matriz gravada fica legivel no banco.
    const papeis = ROLE_VALUES.filter((r) => marcados.includes(r));
    const padrao = dados
      .getAll(`padrão:${chave}`)
      .filter((v): v is string => typeof v === "string");

    const igualAoPadrao =
      papeis.length === padrao.length && papeis.every((r) => padrao.includes(r));
    if (!igualAoPadrao) grants[chave] = [...papeis];
  }

  const entrada = updatePermissionsSchema.safeParse({ grants });
  if (!entrada.success) {
    return falha({
      code: "VALIDATION_FAILED",
      message: "Confira as permissões marcadas.",
      details: entrada.error.issues.map((i) => ({
        field: String(i.path[0] ?? ""),
        message: i.message,
      })),
      traceId: TRACE_LOCAL,
    });
  }

  const resultado = await chamarApi("/permissions", { method: "PUT", body: entrada.data });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/permissoes");
  const alteradas = Object.keys(grants).length;
  return {
    ok: true,
    mensagem:
      alteradas === 0
        ? "Matriz salva. Nenhuma permissão difere do padrão."
        : `Matriz salva. ${alteradas} permissão(oes) diferem do padrão.`,
  };
}
