"use server";

import { revalidatePath } from "next/cache";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Aplica uma licenca nova.
 *
 * O envelope chega colado num campo de texto, e nao por upload de arquivo: e
 * assim que ele viaja - por e-mail, num chamado, numa mensagem - e exigir que o
 * administrador primeiro salve um `.lic` para depois anexar acrescenta um passo
 * que so cria oportunidade de anexar o arquivo errado.
 *
 * A verificacao e OFFLINE, no servidor da instalacao: nada aqui fala com o
 * fabricante, e nenhuma instalacao depende de conexao com a internet para
 * renovar.
 */
export async function aplicarLicenca(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const valor = dados.get("license");
  // Espacos e quebras de linha entram junto no copiar e colar de qualquer
  // cliente de e-mail; recusar por causa deles seria recusar o caso comum.
  const license = typeof valor === "string" ? valor.trim() : "";

  if (license.length === 0) {
    return falha({
      code: "VALIDATION_FAILED",
      message: "Cole a licenca recebida.",
      details: [{ field: "license", message: "informe o texto da licenca" }],
      traceId: TRACE_LOCAL,
    });
  }

  const resultado = await chamarApi("/license/apply", { method: "POST", body: { license } });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/licenca");
  return { ok: true, mensagem: "Licenca aplicada. Ela ja vale nesta requisicao." };
}
