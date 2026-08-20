"use server";

import { revalidatePath } from "next/cache";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Liga e desliga um modulo NESTA empresa.
 *
 * Ativacao e por empresa, e nao por instalacao, porque e isso que o
 * administrador realmente decide: a mesma instalacao pode atender a loja que
 * usa estoque e a transportadora que nao usa. O que existe ou nao no servidor
 * e decisao de empacotamento, e nao muda em tempo de execucao.
 *
 * Desativar NAO apaga dado. O modulo some do menu e as rotas dele passam a
 * responder 403; o cadastro continua inteiro no banco, e reativar traz tudo de
 * volta. Um botao capaz de apagar a base de um modulo inteiro nao existe, e
 * nao e esquecimento.
 */
export async function ativarModulo(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const moduleId = texto(dados.get("moduleId"));
  if (!moduleId) return semModulo();

  const resultado = await chamarApi(`/modules/${encodeURIComponent(moduleId)}/activate`, {
    method: "POST",
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/modulos");
  // O menu inteiro muda: um modulo ativado acrescenta itens de navegacao que o
  // layout ja renderizou. Sem isto, a pessoa ativa e nao ve nada acontecer.
  revalidatePath("/", "layout");
  return { ok: true, mensagem: "Módulo ativado nesta empresa." };
}

export async function desativarModulo(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const moduleId = texto(dados.get("moduleId"));
  if (!moduleId) return semModulo();

  const motivo = texto(dados.get("reason"));
  const resultado = await chamarApi(`/modules/${encodeURIComponent(moduleId)}/deactivate`, {
    method: "POST",
    body: motivo ? { reason: motivo } : {},
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/modulos");
  revalidatePath("/", "layout");
  return {
    ok: true,
    mensagem: "Módulo desativado. Nenhum dado foi apagado: reativar traz tudo de volta.",
  };
}

function texto(valor: FormDataEntryValue | null): string {
  return typeof valor === "string" ? valor.trim() : "";
}

function semModulo(): EstadoDeFormulario {
  return falha({
    code: "VALIDATION_FAILED",
    message: "Módulo não informado.",
    details: [],
    traceId: TRACE_LOCAL,
  });
}
