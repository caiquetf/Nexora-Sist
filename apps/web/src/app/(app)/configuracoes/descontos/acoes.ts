"use server";

import { revalidatePath } from "next/cache";
import { chamarApi, falha } from "../../../../lib/acoes";
import type { EstadoDeFormulario } from "../../../../lib/formulario";

/**
 * Limites de desconto. A validacao do percentual e da API (virgula recusada,
 * no maximo 100); a tela so repassa e mostra o que voltar.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}

export async function definirPadrao(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const resultado = await chamarApi("/sales/discount-policy", {
    method: "PUT",
    body: { defaultLimitPercent: texto(dados, "defaultLimitPercent") },
  });
  if (!resultado.ok) return falha(resultado.error);
  revalidatePath("/configuracoes/descontos");
  return { ok: true, mensagem: "Limite padrão gravado. Vale para quem não tem limite próprio." };
}

/** O desconto de pagamento da loja: percentual e as formas marcadas. */
export async function definirPagamento(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const formas = dados.getAll("paymentDiscountMethods").filter((v) => typeof v === "string");
  const resultado = await chamarApi("/sales/discount-policy/payment", {
    method: "PUT",
    body: {
      paymentDiscountPercent: texto(dados, "paymentDiscountPercent"),
      paymentDiscountMethods: formas,
    },
  });
  if (!resultado.ok) return falha(resultado.error);
  revalidatePath("/configuracoes/descontos");
  return { ok: true, mensagem: "Desconto de pagamento gravado. O caixa já oferece." };
}

/**
 * O limite de uma pessoa. `modo`: "padrao" volta ao da loja, "livre" e sem
 * limite, "proprio" grava o percentual digitado.
 */
export async function definirDaPessoa(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const userId = texto(dados, "userId");
  const modo = texto(dados, "modo");
  const caminho = `/sales/discount-policy/users/${userId}`;
  const resultado =
    modo === "padrao"
      ? await chamarApi(caminho, { method: "DELETE" })
      : await chamarApi(caminho, {
          method: "PUT",
          body: { limitPercent: modo === "livre" ? null : texto(dados, "limitPercent") },
        });
  if (!resultado.ok) return falha(resultado.error);
  revalidatePath("/configuracoes/descontos");
  return {
    ok: true,
    mensagem:
      modo === "padrao"
        ? "Esta pessoa volta ao limite padrão da loja."
        : modo === "livre"
          ? "Esta pessoa agora dá desconto sem limite."
          : "Limite da pessoa gravado.",
  };
}
