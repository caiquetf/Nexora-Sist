"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";
import { resolverParceiro, type ComoResolverParceiro } from "../../../lib/parceiro";

/**
 * Financeiro: emitir título, baixar, estornar e lançar no razão.
 *
 * Não há ação de EDITAR nem de APAGAR lançamento, e a ausência é a regra: o
 * razão é append-only. Corrigir é estornar, e o estorno tem ação própria.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}

function opcional(dados: FormData, campo: string): string | undefined {
  const valor = texto(dados, campo);
  return valor === "" ? undefined : valor;
}

/**
 * O titulo avulso aceita qualquer parceiro - cliente ou fornecedor -, e quem
 * nao esta entre os duzentos da lista chega pelo documento.
 */
const PARCEIRO: ComoResolverParceiro = {
  campoDoId: "partnerId",
  campoDoDocumento: "partnerDocument",
  quem: "parceiro",
  documento: "CPF/CNPJ",
};

export async function emitirTitulo(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const parceiro = await resolverParceiro(dados, PARCEIRO);
  if (!("id" in parceiro)) return parceiro;

  const resposta = await chamarApi<{ id: string }>("/finance/documents", {
    method: "POST",
    body: {
      branchId: texto(dados, "branchId"),
      kind: texto(dados, "kind"),
      partnerId: parceiro.id,
      description: opcional(dados, "description"),
      issueDate: texto(dados, "issueDate"),
      dueDate: texto(dados, "dueDate"),
      amount: texto(dados, "amount"),
      accountId: texto(dados, "accountId"),
      counterAccountId: texto(dados, "counterAccountId"),
      costCenterId: opcional(dados, "costCenterId"),
    },
  });
  if (!resposta.ok) return falha(resposta.error);

  revalidatePath("/financeiro/titulos");
  redirect(`/financeiro/titulos/${resposta.data.id}`);
}

export async function baixarTitulo(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const documentId = texto(dados, "documentId");
  const resposta = await chamarApi(`/finance/documents/${documentId}/settlements`, {
    method: "POST",
    body: {
      settlementDate: texto(dados, "settlementDate"),
      amount: texto(dados, "amount"),
      discount: opcional(dados, "discount"),
      interest: opcional(dados, "interest"),
      bankAccountId: opcional(dados, "bankAccountId"),
      financialAccountId: opcional(dados, "financialAccountId"),
      discountAccountId: opcional(dados, "discountAccountId"),
      interestAccountId: opcional(dados, "interestAccountId"),
      notes: opcional(dados, "notes"),
    },
  });
  if (!resposta.ok) return falha(resposta.error);

  revalidatePath(`/financeiro/titulos/${documentId}`);
  revalidatePath("/financeiro/titulos");
  return { ok: true, mensagem: "Baixa registrada.", traceId: TRACE_LOCAL };
}

export async function estornarBaixa(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const documentId = texto(dados, "documentId");
  const resposta = await chamarApi(`/finance/documents/${documentId}/settlements/reversals`, {
    method: "POST",
    body: { settlementId: texto(dados, "settlementId"), reason: texto(dados, "reason") },
  });
  if (!resposta.ok) return falha(resposta.error);

  revalidatePath(`/financeiro/titulos/${documentId}`);
  return {
    ok: true,
    // Diz o que ACONTECEU, e nao "sucesso": a baixa continua no historico, e o
    // titulo voltou a estar em aberto. Quem le precisa saber as duas coisas.
    mensagem:
      "Estorno lançado. A baixa continua no histórico, e o título voltou a estar em aberto.",
    traceId: TRACE_LOCAL,
  };
}

export async function cancelarTitulo(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const documentId = texto(dados, "documentId");
  const resposta = await chamarApi(`/finance/documents/${documentId}/cancellation`, {
    method: "POST",
    body: { reason: texto(dados, "reason") },
  });
  if (!resposta.ok) return falha(resposta.error);

  revalidatePath(`/financeiro/titulos/${documentId}`);
  return { ok: true, mensagem: "Título cancelado.", traceId: TRACE_LOCAL };
}

export async function criarConta(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const resposta = await chamarApi("/finance/accounts", {
    method: "POST",
    body: {
      code: texto(dados, "code"),
      name: texto(dados, "name"),
      kind: texto(dados, "kind"),
      parentId: opcional(dados, "parentId"),
    },
  });
  if (!resposta.ok) return falha(resposta.error);

  revalidatePath("/financeiro/contas");
  return { ok: true, mensagem: "Conta criada.", traceId: TRACE_LOCAL };
}

/**
 * As linhas do lançamento viajam como listas paralelas, como os itens da venda:
 * `lines.accountId` repetido N vezes, e a POSIÇÃO amarra as três colunas.
 */
export async function lancarNoRazao(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const contas = dados.getAll("lines.accountId").map(String);
  const lados = dados.getAll("lines.side").map(String);
  const valores = dados.getAll("lines.amount").map(String);

  const lines: { accountId: string; side: string; amount: string }[] = [];
  for (const [i, accountId] of contas.entries()) {
    const valor = (valores[i] ?? "").trim();
    // A linha em branco que a tela sempre oferece no fim é descartada.
    if (!accountId.trim() || !valor) continue;
    lines.push({ accountId: accountId.trim(), side: lados[i] ?? "debit", amount: valor });
  }

  if (lines.length < 2) {
    return {
      ok: false,
      mensagem: "Um lançamento precisa de pelo menos um débito e um crédito.",
      traceId: TRACE_LOCAL,
    };
  }

  const resposta = await chamarApi<{ id: string }>("/finance/entries", {
    method: "POST",
    body: {
      branchId: texto(dados, "branchId"),
      entryDate: texto(dados, "entryDate"),
      memo: opcional(dados, "memo"),
      lines,
    },
  });
  if (!resposta.ok) return falha(resposta.error);

  revalidatePath("/financeiro/lancamentos");
  revalidatePath("/financeiro/balancete");
  return { ok: true, mensagem: "Lançamento registrado.", traceId: TRACE_LOCAL };
}

export async function definirContasPadrao(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const resposta = await chamarApi("/finance/preferences/accounts", {
    method: "POST",
    body: {
      clientes: opcional(dados, "clientes"),
      fornecedores: opcional(dados, "fornecedores"),
      receitaDeVendas: opcional(dados, "receitaDeVendas"),
      caixa: opcional(dados, "caixa"),
    },
  });
  if (!resposta.ok) return falha(resposta.error);

  revalidatePath("/financeiro/contas");
  return {
    ok: true,
    mensagem: "Contas padrão salvas. A partir de agora, venda concluída gera título a receber.",
    traceId: TRACE_LOCAL,
  };
}
