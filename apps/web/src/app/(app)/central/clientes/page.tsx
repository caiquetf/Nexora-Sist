import type { Metadata } from "next";
import Link from "next/link";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { FormCliente, Recolhivel } from "../formularios";
import { mensagemDeRecusa, reais, type ClienteResumo } from "../tipos";

export const metadata: Metadata = { title: "Clientes · Central de Licenças" };

export default async function ClientesPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const busca = um(params.q).trim();
  const inativos = um(params.inativos) === "1";
  const consulta = new URLSearchParams();
  if (busca) consulta.set("search", busca);
  if (inativos) consulta.set("includeInactive", "true");

  const [sessao, lista] = await Promise.all([
    exigirSessao(),
    chamarApi<{ items: ClienteResumo[]; truncated: boolean }>(`/central/clients?${consulta}`),
  ]);
  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Clientes"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message)}
        traceId={lista.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-2xl">Clientes</h1>
        <p className="text-sm text-text-muted">Quem compra o NEXORA, e o que cada um deve.</p>
      </header>

      {pode(sessao, "central.license.manage") ? (
        <Recolhivel titulo="Novo cliente" aberto={um(params.novo) === "1"}>
          <FormCliente />
        </Recolhivel>
      ) : null}

      <form className="flex flex-wrap items-end gap-3" role="search">
        <label className="flex flex-col gap-1">
          <span className="text-sm text-text-muted">Buscar por nome ou documento</span>
          <input
            name="q"
            defaultValue={busca}
            className="min-h-11 rounded-md border border-border-control bg-surface px-3"
          />
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" name="inativos" value="1" defaultChecked={inativos} />
          <span>Mostrar inativos</span>
        </label>
        <button
          type="submit"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 hover:bg-background"
        >
          Buscar
        </button>
      </form>

      {lista.data.truncated ? (
        <p role="status" className="text-sm text-warning">
          Mostrando os primeiros 500. Refine a busca para achar quem não aparece.
        </p>
      ) : null}

      {lista.data.items.length === 0 ? (
        <p className="text-sm text-text-muted">
          {busca ? `Nenhum cliente com "${busca}".` : "Nenhum cliente cadastrado ainda."}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
          {lista.data.items.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span>
                <Link href={`/central/clientes/${c.id}`} className="font-medium hover:underline">
                  {c.name}
                </Link>
                {c.isActive ? null : <span className="text-sm text-text-muted"> (inativo)</span>}
                <span className="block text-sm text-text-muted">
                  {c.document}
                  {c.phone ? ` · ${c.phone}` : ""} ·{" "}
                  {c.installationCount === 1
                    ? "1 computador"
                    : `${c.installationCount} computadores`}
                </span>
              </span>
              <span className="text-right text-sm tabular-nums">
                {Number(c.overdueAmount) > 0 ? (
                  <span className="block text-danger">Vencido: {reais(c.overdueAmount)}</span>
                ) : null}
                {Number(c.openAmount) > 0 ? (
                  <span className="block">A receber: {reais(c.openAmount)}</span>
                ) : (
                  <span className="block text-text-muted">Nada a receber</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
