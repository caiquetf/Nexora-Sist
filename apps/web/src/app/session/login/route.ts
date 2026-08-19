import { NextResponse } from "next/server";
import { z } from "zod";
import { apiFetch } from "../../../lib/api";
import { ehSeguro, gravarSessao, type SessionTokens } from "../../../lib/session";

/**
 * Entrada.
 *
 * O navegador manda e-mail e senha para o PROPRIO Next, que fala com a API e
 * guarda os tokens em cookie `httpOnly`. A resposta que volta ao navegador nao
 * contem token nenhum - e essa e a razao de esta rota existir em vez de a tela
 * chamar a API direto.
 */

const entrada = z.object({
  email: z.string().min(1),
  password: z.string().min(1),
  companyId: z.uuid().optional(),
});

/** A API devolve tokens OU a lista de empresas, quando ha mais de uma. */
const resposta = z.union([
  z.object({
    accessToken: z.string(),
    refreshToken: z.string(),
    expiresInSeconds: z.number(),
  }),
  z.object({
    companies: z.array(z.object({ id: z.string(), name: z.string(), role: z.string() })),
  }),
]);

export async function POST(request: Request): Promise<NextResponse> {
  const corpo = entrada.safeParse(await request.json().catch(() => null));
  if (!corpo.success) {
    return NextResponse.json(
      { code: "VALIDATION_FAILED", message: "Informe e-mail e senha.", details: [], traceId: "-" },
      { status: 400 },
    );
  }

  const resultado = await apiFetch<unknown>("/auth/login", {
    method: "POST",
    body: corpo.data,
    // Repassa o IP de quem entrou: e o que a API grava na trilha e usa no
    // limite por IP. Sem isto, toda tentativa da instalacao viria do Next.
    headers: encaminharOrigem(request),
  });

  if (!resultado.ok) {
    return NextResponse.json(resultado.error, { status: resultado.status || 502 });
  }

  const dados = resposta.safeParse(resultado.data);
  if (!dados.success) {
    return NextResponse.json(
      { code: "INTERNAL", message: "Resposta inesperada da API.", details: [], traceId: "-" },
      { status: 502 },
    );
  }

  // Mais de uma empresa: a API nao emitiu token, e a tela pergunta qual.
  if ("companies" in dados.data) {
    return NextResponse.json({ companies: dados.data.companies });
  }

  await gravarSessao(dados.data as SessionTokens, ehSeguro(request));
  // Sem token no corpo. O navegador nao precisa dele, e o que ele nao tem nao
  // pode ser roubado de dentro dele.
  return NextResponse.json({ ok: true });
}

/**
 * Repassa quem originou a requisicao.
 *
 * `x-forwarded-for` acumula: o Next acrescenta a si mesmo a cadeia que o Nginx
 * comecou, e a API - configurada com o numero de saltos - encontra o IP certo na
 * ponta. Sem isto, o limite por IP da API viraria um balde unico para a
 * instalacao inteira, que foi exatamente o defeito corrigido na revisao passada.
 */
function encaminharOrigem(request: Request): Record<string, string> {
  const cabecalhos: Record<string, string> = {};
  const anterior = request.headers.get("x-forwarded-for");
  if (anterior) cabecalhos["x-forwarded-for"] = anterior;
  const agente = request.headers.get("user-agent");
  if (agente) cabecalhos["user-agent"] = agente;
  return cabecalhos;
}
