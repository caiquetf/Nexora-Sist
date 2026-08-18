import { getHealth } from "@/lib/health";

// Sem cache: a saude do sistema e um fato do momento da requisicao.
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const health = await getHealth();

  return (
    <main style={{ padding: "2rem", maxWidth: "48rem", margin: "0 auto" }}>
      <h1>NEXORA ERP</h1>
      <p>Fundacao da Fase 0. Nenhum modulo de negocio instalado ainda.</p>

      <h2>Estado do sistema</h2>
      {health === null ? (
        <p>API indisponivel.</p>
      ) : (
        <ul>
          <li>Status: {health.status}</li>
          <li>Versao: {health.version}</li>
          {health.dependencies.map((d) => (
            <li key={d.name}>
              {d.name}: {d.status}
              {d.latencyMs === undefined ? "" : ` (${d.latencyMs} ms)`}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
