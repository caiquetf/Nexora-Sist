"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chamarApi, falha, TRACE_LOCAL } from "../../../lib/acoes";
import type { EstadoDeFormulario } from "../../../lib/formulario";
import type { InstalacaoDetalhe } from "./tipos";

/**
 * Acoes da Central. A validacao de verdade e da API; aqui so se converte o que
 * o formulario nao sabe mandar (numeros, listas, liga/desliga).
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}

function opcional(dados: FormData, campo: string): string | null {
  return texto(dados, campo) || null;
}

/** Inteiro, ou nada. `Number.isInteger`, e nao `<`: "dez" viraria NaN calado. */
function inteiro(dados: FormData, campo: string): number | null | "invalido" {
  const t = texto(dados, campo);
  if (t === "") return null;
  return /^\d+$/.test(t) && Number.isInteger(Number(t)) ? Number(t) : "invalido";
}

/** "99,90" e "99.90" querem dizer a mesma coisa para quem digita. */
function valor(dados: FormData, campo: string): string {
  const t = texto(dados, campo).replace(/\s/g, "");
  return t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
}

function recusaLocal(campo: string, frase: string): EstadoDeFormulario {
  return { ok: false, mensagem: frase, campos: { [campo]: frase }, traceId: TRACE_LOCAL };
}

// --- clientes ---------------------------------------------------------------

export async function salvarCliente(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "id");
  const corpo = {
    name: texto(dados, "name"),
    document: texto(dados, "document"),
    phone: opcional(dados, "phone"),
    email: opcional(dados, "email"),
    notes: opcional(dados, "notes"),
    ...(id ? { isActive: dados.get("isActive") === "on" } : {}),
  };
  const r = await chamarApi<{ id: string }>(id ? `/central/clients/${id}` : "/central/clients", {
    method: id ? "PATCH" : "POST",
    body: corpo,
  });
  if (!r.ok) return falha(r.error);
  revalidatePath("/central", "layout");
  // Cadastrou: a ficha e onde se cadastra o computador e se emite a licenca.
  if (!id) redirect(`/central/clientes/${r.data.id}`);
  return { ok: true, mensagem: "Cliente atualizado." };
}

// --- instalacoes ------------------------------------------------------------

export async function salvarInstalacao(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "id");
  const planId = opcional(dados, "planId");
  const corpo = id
    ? {
        label: opcional(dados, "label"),
        planId,
        notes: opcional(dados, "notes"),
        isActive: dados.get("isActive") === "on",
      }
    : {
        clientId: texto(dados, "clientId"),
        code: texto(dados, "code"),
        label: opcional(dados, "label"),
        planId,
        notes: null,
      };
  const r = await chamarApi<InstalacaoDetalhe>(
    id ? `/central/installations/${id}` : "/central/installations",
    { method: id ? "PATCH" : "POST", body: corpo },
  );
  if (!r.ok) return falha(r.error);
  revalidatePath("/central", "layout");
  return { ok: true, mensagem: id ? "Instalação atualizada." : "Instalação cadastrada." };
}

// --- planos -----------------------------------------------------------------

export async function salvarPlano(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "id");
  const limites: Record<string, number | null> = {};
  for (const campo of ["maxUsers", "maxBranches", "maxCompanies"]) {
    const n = inteiro(dados, campo);
    if (n === "invalido") return recusaLocal(campo, "Use um número inteiro, ou deixe vazio.");
    limites[campo] = n;
  }
  const meses = inteiro(dados, "termMonths");
  if (meses === "invalido" || meses === null) {
    return recusaLocal("termMonths", "Prazo: um número inteiro de meses.");
  }
  const carencia = inteiro(dados, "graceDays");
  if (carencia === "invalido")
    return recusaLocal("graceDays", "Carência: um número inteiro de dias.");

  const corpo = {
    name: texto(dados, "name"),
    edition: texto(dados, "edition"),
    billingModel: texto(dados, "billingModel"),
    modules: dados.getAll("modules").filter((m): m is string => typeof m === "string"),
    ...limites,
    price: valor(dados, "price") || "0",
    termMonths: meses,
    graceDays: carencia ?? 15,
    isActive: id ? dados.get("isActive") === "on" : true,
  };
  const r = await chamarApi(id ? `/central/plans/${id}` : "/central/plans", {
    method: id ? "PATCH" : "POST",
    body: corpo,
  });
  if (!r.ok) return falha(r.error);
  revalidatePath("/central", "layout");
  return { ok: true, mensagem: id ? "Plano atualizado." : "Plano cadastrado." };
}

// --- cobrancas --------------------------------------------------------------

export async function criarCobranca(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const r = await chamarApi("/central/charges", {
    method: "POST",
    body: {
      clientId: texto(dados, "clientId"),
      installationId: opcional(dados, "installationId"),
      description: texto(dados, "description"),
      amount: valor(dados, "amount"),
      dueDate: texto(dados, "dueDate"),
      notes: opcional(dados, "notes"),
    },
  });
  if (!r.ok) return falha(r.error);
  revalidatePath("/central", "layout");
  return { ok: true, mensagem: "Cobrança lançada." };
}

export async function pagarCobranca(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const r = await chamarApi(`/central/charges/${texto(dados, "id")}/pay`, {
    method: "POST",
    body: {
      paidOn: texto(dados, "paidOn"),
      paidAmount: valor(dados, "paidAmount"),
      paymentMethod: texto(dados, "paymentMethod"),
    },
  });
  if (!r.ok) return falha(r.error);
  revalidatePath("/central", "layout");
  return { ok: true, mensagem: "Pagamento registrado." };
}

export async function desfazerPagamento(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const r = await chamarApi(`/central/charges/${texto(dados, "id")}/unpay`, { method: "POST" });
  if (!r.ok) return falha(r.error);
  revalidatePath("/central", "layout");
  return { ok: true, mensagem: "Pagamento desfeito." };
}

export async function cancelarCobranca(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const r = await chamarApi(`/central/charges/${texto(dados, "id")}/cancel`, {
    method: "POST",
    body: { reason: texto(dados, "reason") },
  });
  if (!r.ok) return falha(r.error);
  revalidatePath("/central", "layout");
  return { ok: true, mensagem: "Cobrança cancelada." };
}

// --- licencas ---------------------------------------------------------------

export type Resposta<T> = { ok: true; dados: T } | { ok: false; mensagem: string };

export async function prepararLicenca(
  installationId: string,
  planId: string | null,
): Promise<Resposta<{ segment: string; payload: Record<string, unknown>; planId: string }>> {
  const r = await chamarApi<{ segment: string; payload: Record<string, unknown>; planId: string }>(
    `/central/installations/${installationId}/licenses/draft`,
    { method: "POST", body: { planId } },
  );
  return r.ok ? { ok: true, dados: r.data } : { ok: false, mensagem: r.error.message };
}

export async function registrarLicenca(
  installationId: string,
  envelope: string,
  planId: string | null,
): Promise<Resposta<{ envelope: string; licenseId: string }>> {
  const r = await chamarApi<{ envelope: string; licenseId: string }>(
    `/central/installations/${installationId}/licenses`,
    { method: "POST", body: { envelope, planId } },
  );
  if (!r.ok) return { ok: false, mensagem: r.error.message };
  revalidatePath("/central", "layout");
  return { ok: true, dados: { envelope: r.data.envelope, licenseId: r.data.licenseId } };
}

export async function textoDaLicenca(
  installationId: string,
  licenseRowId: string,
): Promise<Resposta<string>> {
  const r = await chamarApi<{ envelope: string }>(
    `/central/installations/${installationId}/licenses/${licenseRowId}`,
  );
  return r.ok ? { ok: true, dados: r.data.envelope } : { ok: false, mensagem: r.error.message };
}
