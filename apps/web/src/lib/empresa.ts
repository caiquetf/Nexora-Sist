import { apiFetch } from "./api";
import { lerAcesso } from "./session";

/** Nome da empresa da sessao: o fantasia, ou a razao social se nao houver. */
export async function empresaAtual(): Promise<string> {
  const token = await lerAcesso();
  if (!token) return "";
  const resultado = await apiFetch<{ legalName: string; tradeName: string | null }>(
    "/companies/current",
    { token },
  );
  if (!resultado.ok) return "";
  return resultado.data.tradeName ?? resultado.data.legalName;
}
