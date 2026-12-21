"use server";

import { revalidatePath } from "next/cache";
import { chamarApi, falha, TRACE_LOCAL } from "../../../../lib/acoes";
import type { EstadoDeFormulario } from "../../../../lib/formulario";
import type { CartaoDoCliente } from "./tipos";

/**
 * Cartao fidelidade. A regra e validada na API (selo em inteiro, valores com
 * ponto); a tela converte so o que o formulario nao sabe mandar: o numero de
 * selos e o liga/desliga.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}

export async function definirPrograma(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const selos = texto(dados, "stampsForReward");
  // `Number.isInteger`, e nao comparacao: "dez" viraria NaN e passaria por
  // qualquer `<` sem reclamar (CLAUDE.md).
  if (!/^\d+$/.test(selos) || !Number.isInteger(Number(selos))) {
    return {
      ok: false,
      mensagem: "Selos para o prêmio: um número inteiro.",
      campos: { stampsForReward: "Use um número inteiro, como 10." },
      traceId: TRACE_LOCAL,
    };
  }
  const resultado = await chamarApi("/sales/loyalty/program", {
    method: "PUT",
    body: {
      isActive: dados.get("isActive") === "on",
      stepAmount: texto(dados, "stepAmount"),
      stampsForReward: Number(selos),
      rewardAmount: texto(dados, "rewardAmount"),
    },
  });
  if (!resultado.ok) return falha(resultado.error);
  revalidatePath("/vendas/fidelidade");
  return { ok: true, mensagem: "Regra do cartão gravada. Vale a partir da próxima venda." };
}

/** O cartao de um cliente, para o caixa mostrar os selos e oferecer o premio. */
export async function cartaoDoCliente(
  customerId: string,
): Promise<{ ok: true; cartao: CartaoDoCliente } | { ok: false; mensagem: string }> {
  const r = await chamarApi<CartaoDoCliente>(`/sales/loyalty/cards/${customerId}`);
  return r.ok ? { ok: true, cartao: r.data } : { ok: false, mensagem: r.error.message };
}

/**
 * Clientes pelo nome ou documento, para identificar no caixa. Poucos de
 * proposito: e uma busca para escolher, e quem nao aparece pede um termo
 * melhor - a tela diz isso, em vez de afirmar que o cliente nao existe.
 */
export async function buscarClientes(
  termo: string,
): Promise<
  | { ok: true; clientes: readonly { id: string; nome: string; documento: string | null }[] }
  | { ok: false; mensagem: string }
> {
  const limpo = termo.trim();
  if (limpo.length < 2) return { ok: true, clientes: [] };
  const r = await chamarApi<{
    items: { id: string; legalName: string; tradeName: string | null; document: string | null }[];
  }>(`/registry/partners?role=customer&q=${encodeURIComponent(limpo)}&pageSize=8`);
  if (!r.ok) return { ok: false, mensagem: r.error.message };
  return {
    ok: true,
    clientes: r.data.items.map((p) => ({
      id: p.id,
      nome: p.tradeName || p.legalName,
      documento: p.document,
    })),
  };
}
