"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createBranchSchema, updateBranchSchema, updateCompanySchema } from "@nexora/contracts";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Dados da empresa e das filiais.
 *
 * O CNPJ da empresa nao esta aqui de proposito: ele identifica a pessoa
 * juridica perante o fisco, e trocar o documento de uma empresa que ja tem
 * movimento nao e edicao - e outra empresa. Quem precisa disso cria uma nova.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor : "";
}

function doZod(erro: {
  issues: readonly { path: PropertyKey[]; message: string }[];
}): EstadoDeFormulario {
  return falha({
    code: "VALIDATION_FAILED",
    message: "Confira os campos destacados.",
    details: erro.issues.map((i) => ({ field: String(i.path[0] ?? ""), message: i.message })),
    traceId: TRACE_LOCAL,
  });
}

export async function atualizarEmpresa(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const nomeFantasia = texto(dados, "tradeName").trim();
  const entrada = updateCompanySchema.safeParse({
    legalName: texto(dados, "legalName"),
    // Campo apagado vira `null`, e nao string vazia: no banco a ausencia de
    // nome fantasia e nula, e "" apareceria como um nome em branco na tela.
    tradeName: nomeFantasia.length > 0 ? nomeFantasia : null,
    baseCurrency: texto(dados, "baseCurrency"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi("/companies/current", {
    method: "PATCH",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/empresa");
  return { ok: true, mensagem: "Dados da empresa atualizados." };
}

export async function criarFilial(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const doc = texto(dados, "document").trim();
  const entrada = createBranchSchema.safeParse({
    code: texto(dados, "code"),
    name: texto(dados, "name"),
    ...(doc.length > 0 ? { document: doc } : {}),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi("/companies/current/branches", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/empresa");
  // Volta para a empresa, onde a filial nova aparece na lista. Ficar no
  // formulario com os campos limpos le como "nao salvou".
  redirect("/empresa");
}

export async function atualizarFilial(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "branchId");
  if (!id) return { ok: false, mensagem: "Filial não informada." };

  const doc = texto(dados, "document").trim();
  const entrada = updateBranchSchema.safeParse({
    name: texto(dados, "name"),
    document: doc.length > 0 ? doc : null,
    isActive: dados.get("isActive") === "on",
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi(`/companies/current/branches/${id}`, {
    method: "PATCH",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/empresa");
  return { ok: true, mensagem: "Filial atualizada." };
}
