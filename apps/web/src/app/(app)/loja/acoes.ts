"use server";

import { revalidatePath } from "next/cache";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * As acoes da ficha do pedido.
 *
 * Nenhuma delas some com a resposta do servidor: quando o aceite falha por
 * falta de estoque, a frase que o servidor devolve diz QUANTO falta e o que
 * fazer - transferir, comprar ou recusar. Trocar por um "não foi possível"
 * nosso apagaria a unica informacao acionavel.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor : "";
}

export async function aceitar(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  const customerId = texto(dados, "customerId").trim();
  if (!id) return { ok: false, mensagem: "Pedido não informado." };

  // O cliente e obrigatorio e vem do CADASTRO. Quem compra uma vez no site nao
  // vira cliente do ERP automaticamente - criar parceiro por pedido encheria o
  // cadastro de linhas que ninguem pediu.
  if (!customerId) {
    return falha({
      code: "VALIDATION_FAILED",
      message: "Escolha o cliente do cadastro que vai receber esta venda.",
      details: [{ field: "customerId", message: "escolha um cliente" }],
      traceId: TRACE_LOCAL,
    });
  }

  const resultado = await chamarApi<{ id: string }>(`/loja/orders/${id}/accept`, {
    method: "POST",
    body: { customerId },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/loja/${id}`);
  revalidatePath("/loja");
  return { ok: true, mensagem: "Pedido aceito. A venda foi criada e o estoque, baixado." };
}

export async function recusar(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  const motivo = texto(dados, "motivo").trim();
  if (!id) return { ok: false, mensagem: "Pedido não informado." };

  // Motivo fechado e obrigatorio: sem ele, "por que estamos recusando tanto?"
  // deixaria de ter resposta por consulta.
  if (!motivo) {
    return falha({
      code: "VALIDATION_FAILED",
      message: "Diga por que este pedido está sendo recusado.",
      details: [{ field: "motivo", message: "escolha o motivo" }],
      traceId: TRACE_LOCAL,
    });
  }

  const resultado = await chamarApi<{ id: string }>(`/loja/orders/${id}/refuse`, {
    method: "POST",
    body: { motivo, observacao: texto(dados, "observacao").trim() || null },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/loja/${id}`);
  revalidatePath("/loja");
  return { ok: true, mensagem: "Pedido recusado. A mercadoria voltou para a vitrine." };
}

export async function cancelar(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  if (!id) return { ok: false, mensagem: "Pedido não informado." };

  const resultado = await chamarApi<{ id: string }>(`/loja/orders/${id}/cancel`, {
    method: "POST",
    body: { observacao: texto(dados, "observacao").trim() || null },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/loja/${id}`);
  revalidatePath("/loja");
  return { ok: true, mensagem: "Pedido cancelado. A mercadoria voltou para a vitrine." };
}
