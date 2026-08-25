import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { ListaDeCompras } from "./lista";
import { mensagemDeRecusa } from "./recusa";
import { ROTULO_DO_ESTADO, type PaginaDeCompras } from "./tipos";

export const metadata: Metadata = { title: "Compras · NEXORA" };

export default async function ComprasPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const status = primeiro(params.status) ?? "";
  const page = Math.max(1, Number.parseInt(primeiro(params.page) ?? "1", 10) || 1);

  const consulta = new URLSearchParams({ page: String(page) });
  if (status) consulta.set("status", status);

  const [sessao, lista, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<PaginaDeCompras>(`/purchases/orders?${consulta.toString()}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Compras"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message, "as compras")}
        traceId={lista.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Compras</h1>
        {pode(sessao, "purchases.order.create") ? (
          <Link
            href="/compras/nova"
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            Nova cotação
          </Link>
        ) : null}
      </header>

      {/* O filtro vai na URL, e funciona sem JavaScript. */}
      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-muted">Situação</span>
          <select
            name="status"
            defaultValue={status}
            className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-56"
          >
            <option value="">Todas</option>
            {Object.entries(ROTULO_DO_ESTADO).map(([valor, rotulo]) => (
              <option key={valor} value={valor}>
                {rotulo}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
        >
          Filtrar
        </button>
        {status ? (
          <Link href="/compras" className="min-h-11 self-center text-sm hover:underline">
            Limpar
          </Link>
        ) : null}
      </form>

      <ListaDeCompras
        compras={lista.data.items}
        total={lista.data.total}
        page={lista.data.page}
        pageSize={lista.data.pageSize}
        filtrada={status !== ""}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
      />
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
