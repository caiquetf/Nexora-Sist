import { healthResponseSchema, type HealthResponse } from "@nexora/contracts";

/**
 * URL interna da API. O navegador nunca fala com a API diretamente: o Next
 * roda no servidor e o Nginx e a unica porta exposta (ARCHITECTURE.md 3.1).
 */
const API_URL = process.env.API_INTERNAL_URL ?? "http://localhost:3001";

/**
 * Le a saude da API. Devolve `null` quando a API esta fora do ar, para que a
 * pagina renderize um estado degradado em vez de quebrar - o usuario precisa
 * ver que o sistema esta indisponivel, nao uma tela de erro do framework.
 *
 * A resposta e validada com o mesmo schema que a API usa para produzi-la, entao
 * uma divergencia de contrato aparece aqui e nao como `undefined` na tela.
 */
export async function getHealth(): Promise<HealthResponse | null> {
  try {
    const response = await fetch(`${API_URL}/api/v1/health`, { cache: "no-store" });
    if (!response.ok) return null;
    const parsed = healthResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
