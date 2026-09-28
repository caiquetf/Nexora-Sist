import { dataLocal } from "@nexora/contracts";
import { NextResponse, type NextRequest } from "next/server";
import { pedirApi } from "../../../../lib/acoes";

/**
 * Baixa a trilha de auditoria em CSV.
 *
 * Precisa existir aqui, e nao como link direto para a API: o token vive num
 * cookie `httpOnly` e o navegador nao o tem para montar o `Authorization`. Este
 * caminho le o cookie no servidor, chama a API e repassa o corpo.
 *
 * Repassa em fluxo, sem carregar na memoria: a exportacao de uma instalacao com
 * anos de trilha pode ter centenas de milhares de linhas, e ler tudo antes de
 * responder derrubaria o Next em vez de entregar o arquivo.
 *
 * A query chega inteira da tela. Exportar o conjunto completo enquanto a tela
 * mostra um periodo filtrado produz um arquivo que ninguem pediu - e a pessoa
 * so descobre depois de abrir.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const consulta = request.nextUrl.searchParams.toString();
  const resposta = await pedirApi(`/audit/export${consulta ? `?${consulta}` : ""}`);

  if (!resposta.ok || !resposta.body) {
    // Sem corpo nao ha arquivo. Devolve o status da API para que a tela nao
    // ofereca um download que salvaria uma pagina de erro com extensao .csv.
    return NextResponse.json(
      { error: "Não foi possível gerar a exportação." },
      { status: resposta.status },
    );
  }

  const nome = `auditoria-${dataLocal()}.csv`;
  return new Response(resposta.body, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${nome}"`,
      // A trilha e dado de cliente: nenhum intermediario guarda copia.
      "cache-control": "no-store",
    },
  });
}
