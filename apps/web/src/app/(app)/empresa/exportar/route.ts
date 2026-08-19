import { NextResponse } from "next/server";
import { pedirApi } from "../../../../lib/acoes";

/**
 * Baixa todos os dados da empresa, em formato aberto.
 *
 * Mesmo caminho da exportacao da auditoria, e pelo mesmo motivo: o token vive
 * num cookie `httpOnly` e o navegador nao o tem para montar o `Authorization`.
 *
 * Repassa em FLUXO. Uma base com anos de movimento nao cabe na memoria do
 * Next, e ler tudo antes de responder derrubaria o processo justamente na
 * instalacao maior - a que mais depende disto funcionar.
 */
export async function GET(): Promise<Response> {
  const resposta = await pedirApi("/export");

  if (!resposta.ok || !resposta.body) {
    // Sem corpo nao ha arquivo. Devolver o status evita salvar uma pagina de
    // erro com nome de exportacao - e descobrir isso ao abrir o arquivo.
    return NextResponse.json(
      { error: "Nao foi possivel gerar a exportacao." },
      { status: resposta.status === 0 ? 502 : resposta.status },
    );
  }

  const nome = `nexora-dados-${new Date().toISOString().slice(0, 10)}.ndjson`;
  return new Response(resposta.body, {
    status: 200,
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "content-disposition": `attachment; filename="${nome}"`,
      "cache-control": "no-store",
    },
  });
}
