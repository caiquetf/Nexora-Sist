import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { ListaDeNotas } from "./lista";
import { mensagemDeRecusa } from "./recusa";
import { ROTULO_DA_SITUACAO, SITUACOES, type DocumentoFiscal } from "./tipos";

export const metadata: Metadata = { title: "Notas fiscais · NEXORA" };

export default async function FiscalPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const bruto = primeiro(params.situacao) ?? "";
  // Situacao fora da lista e ignorada, e nao enviada: a API recusaria com 400,
  // e a tela mostraria erro para um parametro que so pode ter vindo da barra de
  // endereco.
  const situacao = (SITUACOES as readonly string[]).includes(bruto) ? bruto : "";

  const consulta = new URLSearchParams();
  if (situacao) consulta.set("situacao", situacao);

  const [, lista, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<DocumentoFiscal[]>(`/fiscal/documents?${consulta.toString()}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Notas fiscais"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message, "as notas fiscais")}
        traceId={lista.error.traceId}
      />
    );
  }

  const pendentes = lista.data.filter((n) => n.situacao === "transmitido").length;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Notas fiscais</h1>
      </header>

      {/* O estado que pede acao aparece ANTES da lista. Uma nota enviada sem
          resposta pode estar autorizada na SEFAZ, e quem nao consultar vai
          emitir outra - que e como se duplica nota. */}
      {pendentes > 0 ? (
        <p role="status" className="rounded-lg border-l-4 border-warning bg-surface p-3 text-sm">
          {pendentes === 1
            ? "Há 1 nota enviada sem resposta da SEFAZ."
            : `Há ${pendentes} notas enviadas sem resposta da SEFAZ.`}{" "}
          Abra cada uma e use <strong>Consultar na SEFAZ</strong> — elas podem já estar autorizadas,
          e emitir outra no lugar duplicaria a nota.
        </p>
      ) : null}

      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-muted">Situação</span>
          <select
            name="situacao"
            defaultValue={situacao}
            className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-64"
          >
            <option value="">Todas</option>
            {SITUACOES.map((valor) => (
              <option key={valor} value={valor}>
                {ROTULO_DA_SITUACAO[valor]}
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
        {situacao ? (
          <Link href="/fiscal" className="min-h-11 self-center text-sm hover:underline">
            Limpar
          </Link>
        ) : null}
      </form>

      <ListaDeNotas
        notas={lista.data}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        filtrada={situacao !== ""}
      />
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
