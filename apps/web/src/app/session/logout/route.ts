import { NextResponse } from "next/server";
import { apiFetch } from "../../../lib/api";
import { lerAcesso, limparSessao } from "../../../lib/session";

/**
 * Saida.
 *
 * Avisa a API - que gira o nonce e derruba TODO token ja emitido para a pessoa -
 * e apaga os cookies. A ordem importa pouco, mas o apagamento acontece de
 * qualquer forma: se a API estiver fora do ar, sair localmente ainda precisa
 * funcionar. Ficar preso dentro do sistema porque o servidor nao respondeu seria
 * o pior comportamento possivel num computador compartilhado.
 */
export async function POST(): Promise<NextResponse> {
  const token = await lerAcesso();
  if (token) await apiFetch("/auth/logout", { method: "POST", token });
  await limparSessao();
  return NextResponse.json({ ok: true });
}
