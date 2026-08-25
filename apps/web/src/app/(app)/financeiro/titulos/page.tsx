import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../recusa";
import { ROTULO_DA_SITUACAO, type PaginaDeTitulos } from "../tipos";
import { ListaDeTitulos } from "./lista";

export const metadata: Metadata = { title: "Títulos · NEXORA" };

interface ParceiroResumo {
  readonly id: string;
  readonly legalName: string;
  readonly tradeName: string | null;
}

export default async function TitulosPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const kind = primeiro(params.kind) ?? "";
  const status = primeiro(params.status) ?? "";
  const page = Math.max(1, Number.parseInt(primeiro(params.page) ?? "1", 10) || 1);

  const consulta = new URLSearchParams({ page: String(page) });
  if (kind) consulta.set("kind", kind);
  if (status) consulta.set("status", status);

  const [sessao, lista, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<PaginaDeTitulos>(`/finance/documents?${consulta.toString()}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Títulos"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message, "os títulos")}
        traceId={lista.error.traceId}
      />
    );
  }

  // Os nomes dos parceiros DESTA PAGINA, e nao os duzentos primeiros do
  // cadastro. Com a janela fixa, o titulo do parceiro 201 em diante aparecia
  // como "(removido do cadastro)" - a tela afirmando que o cadastro sumiu
  // quando ele existe, que e pior do que nao mostrar nome nenhum. Mesmo defeito
  // de janela que a busca de produto teve na Fase 7.
  const nomes = await nomesDosParceiros(lista.data.items.map((t) => t.partnerId));

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Contas a pagar e receber</h1>
        {pode(sessao, "finance.entry.post") ? (
          <Link
            href="/financeiro/titulos/novo"
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            Novo título
          </Link>
        ) : null}
      </header>

      {/* Os filtros vão na URL, e funcionam sem JavaScript. */}
      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-muted">Espécie</span>
          <select
            name="kind"
            defaultValue={kind}
            className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-48"
          >
            <option value="">Todas</option>
            <option value="receivable">A receber</option>
            <option value="payable">A pagar</option>
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-muted">Situação</span>
          <select
            name="status"
            defaultValue={status}
            className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-48"
          >
            <option value="">Todas</option>
            {Object.entries(ROTULO_DA_SITUACAO).map(([valor, rotulo]) => (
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
        {kind || status ? (
          <Link href="/financeiro/titulos" className="min-h-11 self-center text-sm hover:underline">
            Limpar
          </Link>
        ) : null}
      </form>

      <ListaDeTitulos
        titulos={lista.data.items}
        total={lista.data.total}
        page={lista.data.page}
        pageSize={lista.data.pageSize}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        nomeDoParceiro={nomes}
      />
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}

/**
 * Resolve os parceiros por ID, um por id DISTINTO da pagina.
 *
 * Uma pagina tem no maximo `pageSize` titulos, entao o pior caso e uma consulta
 * por parceiro distinto dela - limitado por construcao, ao contrario da janela
 * fixa que a versao anterior usava.
 */
async function nomesDosParceiros(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const nomes = new Map<string, string>();
  await Promise.all(
    [...new Set(ids)].map(async (id) => {
      const res = await chamarApi<ParceiroResumo>(`/registry/partners/${id}`);
      if (res.ok) nomes.set(id, res.data.tradeName ?? res.data.legalName);
    }),
  );
  return nomes;
}
