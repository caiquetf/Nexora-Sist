"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao } from "../../../../lib/sessao-servidor";

/** Um produto achado pelo codigo exato, para a lista do orcamento. */
export interface ProdutoDoOrcamento {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unitCode: string;
  readonly salePrice: string | null;
}

/**
 * O produto pelo codigo EXATO (SKU ou codigo de barras), como no caixa. A
 * busca da API e por trecho; a comparacao exata e daqui, sobre os poucos que
 * voltam, e "nenhum" so e dito quando nenhum dos que voltaram bate.
 */
export async function consultarItem(
  codigo: string,
): Promise<{ ok: true; produto: ProdutoDoOrcamento } | { ok: false; mensagem: string }> {
  const limpo = codigo.trim();
  if (!limpo) return { ok: false, mensagem: "Digite o código do produto." };
  const r = await chamarApi<{
    items: (ProdutoDoOrcamento & { barcode: string | null; isActive: boolean })[];
  }>(`/registry/products?code=${encodeURIComponent(limpo)}&pageSize=5`);
  if (!r.ok) return { ok: false, mensagem: r.error.message };
  const alvo = limpo.toUpperCase();
  const exatos = r.data.items.filter(
    (p) => p.sku.toUpperCase() === alvo || (p.barcode ?? "").toUpperCase() === alvo,
  );
  if (exatos.length > 1) {
    return { ok: false, mensagem: "Mais de um produto com este código. Use o SKU." };
  }
  const p = exatos[0];
  if (!p) return { ok: false, mensagem: `Nenhum produto com o código "${limpo}".` };
  return {
    ok: true,
    produto: { id: p.id, sku: p.sku, name: p.name, unitCode: p.unitCode, salePrice: p.salePrice },
  };
}

export interface EntradaDoOrcamentoRapido {
  /** Cliente ja cadastrado, ou um novo so com nome e telefone. */
  readonly cliente: { readonly id: string } | { readonly nome: string; readonly telefone: string };
  readonly itens: readonly { readonly productId: string; readonly quantity: string }[];
  readonly observacao?: string;
}

/**
 * O orcamento de WhatsApp: cliente novo entra so com nome e telefone, como
 * pessoa fisica sem documento - o cadastro completo fica para quando ele
 * comprar. Depois de criado, vai direto para a folha de impressao.
 */
export async function criarOrcamentoRapido(
  entrada: EntradaDoOrcamentoRapido,
): Promise<{ ok: false; mensagem: string }> {
  if (entrada.itens.length === 0) {
    return { ok: false, mensagem: "Inclua ao menos um produto no orçamento." };
  }
  const sessao = await exigirSessao();
  let branchId = sessao.branchId;
  if (!branchId) {
    const filiais = await chamarApi<BranchSummary[]>("/companies/current/branches");
    if (!filiais.ok) return { ok: false, mensagem: filiais.error.message };
    const ativa =
      filiais.data.find((f) => f.isActive && f.isHeadquarters) ??
      filiais.data.find((f) => f.isActive);
    if (!ativa) return { ok: false, mensagem: "Nenhuma filial ativa para emitir o orçamento." };
    branchId = ativa.id;
  }

  let customerId: string;
  if ("id" in entrada.cliente) {
    customerId = entrada.cliente.id;
  } else {
    const nome = entrada.cliente.nome.trim();
    const telefone = entrada.cliente.telefone.trim();
    if (nome.length < 2) return { ok: false, mensagem: "Digite o nome do cliente." };
    if (telefone.replace(/[^0-9]/g, "").length < 8) {
      return { ok: false, mensagem: "Digite o telefone do cliente, com DDD." };
    }
    const novo = await chamarApi<{ id: string }>("/registry/partners", {
      method: "POST",
      body: { roles: ["customer"], personType: "individual", legalName: nome, phone: telefone },
    });
    if (!novo.ok) return { ok: false, mensagem: novo.error.message };
    customerId = novo.data.id;
  }

  const criado = await chamarApi<{ id: string }>("/sales/orders", {
    method: "POST",
    body: {
      branchId,
      customerId,
      items: entrada.itens.map((i) => ({ productId: i.productId, quantity: i.quantity })),
      ...(entrada.observacao?.trim() ? { notes: entrada.observacao.trim() } : {}),
    },
  });
  if (!criado.ok) return { ok: false, mensagem: criado.error.message };
  revalidatePath("/vendas");
  redirect(`/vendas/${criado.data.id}/imprimir`);
}
