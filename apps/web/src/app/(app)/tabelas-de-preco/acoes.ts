"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createPriceTableSchema,
  priceTableItemSchema,
  updatePriceTableSchema,
} from "@nexora/module-registry/contracts";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";
import { acharProdutoPorCodigo } from "../../../lib/produto-por-codigo";

/**
 * Tabelas de preco. Os schemas vem do MODULO: a tela e a API recusam pela
 * mesma regra, e o percentual com virgula e recusado nos dois lados.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}

function doZod(erro: {
  issues: readonly { path: PropertyKey[]; message: string }[];
}): EstadoDeFormulario {
  return falha({
    code: "VALIDATION_FAILED",
    message: "Confira os campos destacados.",
    details: erro.issues.map((i) => ({ field: i.path.map(String).join("."), message: i.message })),
    traceId: TRACE_LOCAL,
  });
}

function revalidar(id?: string): void {
  revalidatePath("/tabelas-de-preco");
  if (id) revalidatePath(`/tabelas-de-preco/${id}`);
}

export async function criarTabela(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = createPriceTableSchema.safeParse({
    name: texto(dados, "name"),
    adjustmentPercent: texto(dados, "adjustmentPercent") || "0",
    notes: texto(dados, "notes"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi<{ id: string }>("/registry/price-tables", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidar();
  // Direto para a ficha: o passo seguinte de quem cria a tabela e dar os
  // precos fixos e escolher os clientes.
  redirect(`/tabelas-de-preco/${resultado.data.id}`);
}

export async function alterarTabela(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "tableId");
  const entrada = updatePriceTableSchema.safeParse({
    name: texto(dados, "name"),
    adjustmentPercent: texto(dados, "adjustmentPercent") || "0",
    // Checkbox desmarcado nao vai no formulario: ausente e "desativada".
    isActive: dados.get("isActive") === "on",
    notes: texto(dados, "notes"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi(`/registry/price-tables/${id}`, {
    method: "PATCH",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidar(id);
  return { ok: true, mensagem: "Tabela atualizada. Vale para os próximos orçamentos." };
}

export async function definirPrecoFixo(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "tableId");
  const entrada = priceTableItemSchema.safeParse({ price: texto(dados, "price") });
  if (!entrada.success) return doZod(entrada.error);

  const achado = await acharProdutoPorCodigo(texto(dados, "productCode"));
  if (!achado.ok) {
    return {
      ok: false,
      mensagem: achado.mensagem,
      campos: { productCode: achado.mensagem },
      traceId: TRACE_LOCAL,
    };
  }

  const resultado = await chamarApi(`/registry/price-tables/${id}/items/${achado.id}`, {
    method: "PUT",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidar(id);
  return { ok: true, mensagem: "Preço fixo gravado." };
}

export async function removerPrecoFixo(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "tableId");
  const produto = texto(dados, "productId");
  const resultado = await chamarApi(`/registry/price-tables/${id}/items/${produto}`, {
    method: "DELETE",
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidar(id);
  return { ok: true, mensagem: "Preço fixo retirado: o produto segue o ajuste da tabela." };
}

export async function definirTabelaDoCliente(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const parceiro = texto(dados, "partnerId");
  const tabela = texto(dados, "priceTableId");
  const resultado = await chamarApi(`/registry/partners/${parceiro}/price-table`, {
    method: "PUT",
    body: { priceTableId: tabela || null },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/parceiros/${parceiro}`);
  revalidar();
  return {
    ok: true,
    mensagem: tabela
      ? "Tabela do cliente gravada. Vale para os próximos orçamentos."
      : "O cliente volta ao preço de venda.",
  };
}
