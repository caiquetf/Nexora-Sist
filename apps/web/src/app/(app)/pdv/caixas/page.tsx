import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { Badge, Tabela, type Coluna } from "../../../../ui";
import { mensagemDeRecusa } from "../recusa";
import { dinheiro, type SessaoResumo } from "../tipos";

export const metadata: Metadata = { title: "Caixas · NEXORA" };

/**
 * Os turnos, do mais recente para o mais antigo.
 *
 * A DIFERENÇA é a coluna que importa: é para vê-la que alguém abre esta tela.
 * Zero não é o mesmo que vazio — zero é "bateu", e vazio é "ainda não foi
 * conferido".
 */
export default async function CaixasPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const status = primeiro(params.status) ?? "";

  const consulta = new URLSearchParams();
  if (status) consulta.set("status", status);

  const [lista, empresa] = await Promise.all([
    chamarApi<readonly SessaoResumo[]>(`/pos/sessions?${consulta.toString()}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Caixas"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message, "os caixas")}
        traceId={lista.error.traceId}
      />
    );
  }

  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";

  const colunas: readonly Coluna<SessaoResumo>[] = [
    {
      key: "number",
      header: "Caixa",
      celula: (s) => (
        <Link href={`/pdv/caixas/${s.id}`} className="font-mono text-xs hover:underline">
          {s.number}
        </Link>
      ),
    },
    { key: "terminal", header: "Terminal", celula: (s) => s.terminalName ?? "—" },
    {
      key: "abertura",
      header: "Aberto em",
      celula: (s) => new Date(s.openedAt).toLocaleString("pt-BR"),
    },
    {
      key: "status",
      header: "Situação",
      celula: (s) =>
        s.status === "open" ? (
          <Badge tone="success">Aberto</Badge>
        ) : (
          <Badge tone="neutral">Fechado</Badge>
        ),
    },
    {
      key: "diferenca",
      header: "Diferença",
      numerico: true,
      celula: (s) => {
        // Aberto ainda não tem diferença: mostrar zero aqui diria "bateu" para
        // um turno que ninguém contou.
        if (s.differenceAmount === null) return <span className="text-text-muted">—</span>;
        const valor = Number.parseFloat(s.differenceAmount);
        return (
          <span className={valor === 0 ? "" : "font-semibold text-danger"}>
            {dinheiro(s.differenceAmount, moeda)}
          </span>
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Caixas e conferências</h1>
        <Link href="/pdv" className="min-h-11 self-center text-sm hover:underline">
          Frente de caixa
        </Link>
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
            <option value="">Todos</option>
            <option value="open">Abertos</option>
            <option value="closed">Fechados</option>
          </select>
        </label>
        <button
          type="submit"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
        >
          Filtrar
        </button>
        {status ? (
          <Link href="/pdv/caixas" className="min-h-11 self-center text-sm hover:underline">
            Limpar
          </Link>
        ) : null}
      </form>

      <Tabela
        titulo="Turnos de caixa da empresa"
        colunas={colunas}
        linhas={lista.data}
        chave={(s) => s.id}
        filtrada={status !== ""}
        vazio="Nenhum caixa aberto até agora."
        vazioFiltrado="Nenhum caixa nesta situação."
      />
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
