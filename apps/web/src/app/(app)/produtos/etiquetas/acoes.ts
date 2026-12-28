"use server";

import { revalidatePath } from "next/cache";
import { chamarApi } from "../../../../lib/acoes";
import type { ItemDaFila, ParaAFila, RespostaDaFila } from "./tipos";

/**
 * A fila de etiquetas. Toda acao devolve a fila inteira que o banco tem depois
 * dela: a tela mostra a resposta, e nunca uma conta feita por conta propria.
 */
async function responder(
  r: Awaited<ReturnType<typeof chamarApi<ItemDaFila[]>>>,
): Promise<RespostaDaFila> {
  if (!r.ok) return { ok: false, mensagem: r.error.message };
  revalidatePath("/produtos/etiquetas");
  return { ok: true, itens: r.data };
}

export async function incluirNaFila(itens: readonly ParaAFila[]): Promise<RespostaDaFila> {
  if (itens.length === 0) return { ok: false, mensagem: "Nenhum produto para a fila." };
  return responder(
    await chamarApi<ItemDaFila[]>("/registry/label-queue", {
      method: "POST",
      body: { items: itens },
    }),
  );
}

export async function alterarNaFila(
  id: string,
  mudanca: Partial<Pick<ParaAFila, "quantity" | "model">>,
): Promise<RespostaDaFila> {
  return responder(
    await chamarApi<ItemDaFila[]>(`/registry/label-queue/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: mudanca,
    }),
  );
}

export async function removerDaFila(id: string): Promise<RespostaDaFila> {
  return responder(
    await chamarApi<ItemDaFila[]>(`/registry/label-queue/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  );
}

/** A fila inteira, ou so um tipo: o que acabou de ser impresso. */
export async function limparFila(model?: "produto" | "roupa"): Promise<RespostaDaFila> {
  const filtro = model ? `?model=${model}` : "";
  return responder(
    await chamarApi<ItemDaFila[]>(`/registry/label-queue${filtro}`, { method: "DELETE" }),
  );
}
