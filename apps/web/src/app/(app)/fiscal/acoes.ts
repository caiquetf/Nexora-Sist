"use server";

import { revalidatePath } from "next/cache";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * As acoes da ficha da nota.
 *
 * Nenhuma delas some com a resposta: o que a SEFAZ disse E a informacao, e
 * engoli-la deixaria o operador olhando uma tela que mudou sem explicar por que.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor : "";
}

interface RespostaFiscal {
  readonly situacao: string;
  readonly mensagem: string;
}

export async function transmitir(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "documentId");
  if (!id) return { ok: false, mensagem: "Documento não informado." };

  const resultado = await chamarApi<RespostaFiscal>(`/fiscal/documents/${id}/transmit`, {
    method: "POST",
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/fiscal/${id}`);
  // A mensagem vem do servidor porque e ela que diz o que fazer - inclusive
  // "nao transmita de novo", que e o unico caminho seguro quando a SEFAZ nao
  // respondeu. Trocar por um "enviado com sucesso" nosso apagaria isso.
  return { ok: true, mensagem: resultado.data.mensagem };
}

export async function consultar(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "documentId");
  if (!id) return { ok: false, mensagem: "Documento não informado." };

  const resultado = await chamarApi<RespostaFiscal>(`/fiscal/documents/${id}/query`, {
    method: "POST",
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/fiscal/${id}`);
  return { ok: true, mensagem: resultado.data.mensagem };
}

export async function cancelar(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "documentId");
  if (!id) return { ok: false, mensagem: "Documento não informado." };

  const justificativa = texto(dados, "justificativa").trim();
  // A SEFAZ exige quinze caracteres. Recusar aqui poupa a ida ate ela para
  // descobrir isso - e a API e o banco recusam tambem, porque a tela nunca e a
  // unica guarda.
  if (justificativa.length < 15) {
    return falha({
      code: "VALIDATION_FAILED",
      message: "A SEFAZ exige ao menos 15 caracteres na justificativa.",
      details: [{ field: "justificativa", message: "escreva ao menos 15 caracteres" }],
      traceId: TRACE_LOCAL,
    });
  }

  const resultado = await chamarApi<RespostaFiscal>(`/fiscal/documents/${id}/cancel`, {
    method: "POST",
    body: { justificativa },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/fiscal/${id}`);
  return { ok: true, mensagem: resultado.data.mensagem };
}
