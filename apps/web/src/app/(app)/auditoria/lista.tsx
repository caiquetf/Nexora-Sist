"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import type { AuditRecord } from "@nexora/contracts";
import { Badge, Tabela, type Coluna } from "../../../ui";
import { dataHora } from "../../../lib/rotulos";

export interface FiltroDeAuditoria {
  readonly action: string;
  readonly outcome: string;
  readonly from: string;
  readonly to: string;
}

/**
 * Trilha de auditoria.
 *
 * Diferente das outras listagens em duas coisas:
 *
 * 1. **A ordem e sempre do mais recente para o mais antigo, e nao se troca.**
 *    Quem abre a auditoria esta investigando algo que acabou de acontecer.
 * 2. **A exportacao carrega os MESMOS filtros da tela.** Exportar o conjunto
 *    completo enquanto a tela mostra uma semana produz um arquivo que ninguem
 *    pediu, e a pessoa so descobre depois de abrir.
 */
export function ListaDeAuditoria({
  registros,
  total,
  page,
  pageSize,
  filtro,
}: {
  readonly registros: readonly AuditRecord[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly filtro: FiltroDeAuditoria;
}) {
  const router = useRouter();
  const caminho = usePathname();
  const parametros = useSearchParams();
  const [carregando, iniciar] = useTransition();

  function irParaPagina(pagina: number): void {
    const proximos = new URLSearchParams(parametros.toString());
    proximos.set("page", String(pagina));
    iniciar(() => router.push(`${caminho}?${proximos.toString()}`));
  }

  const filtrada = Object.values(filtro).some((v) => v.length > 0);
  const exportacao = new URLSearchParams(parametros.toString());
  // A pagina nao vai junto: exportar so a pagina visivel produz um arquivo
  // silenciosamente incompleto.
  exportacao.delete("page");

  const colunas: readonly Coluna<AuditRecord>[] = [
    {
      key: "occurredAt",
      header: "Quando",
      celula: (r) => dataHora(r.occurredAt),
      numerico: true,
    },
    {
      key: "action",
      header: "Ação",
      celula: (r) => <code className="font-mono text-xs">{r.action}</code>,
    },
    {
      key: "user",
      header: "Quem",
      // Ator nulo e o proprio sistema - migration, tarefa agendada, gatilho.
      // Deixar a celula vazia faria parecer registro incompleto.
      celula: (r) => r.userName ?? r.userEmail ?? <span className="text-text-muted">Sistema</span>,
    },
    {
      key: "entity",
      header: "Registro",
      celula: (r) =>
        r.entityType ? (
          <span className="flex flex-col">
            <span>{r.entityType}</span>
            {r.entityId ? (
              <code className="font-mono text-xs text-text-muted">{r.entityId}</code>
            ) : null}
          </span>
        ) : (
          "—"
        ),
    },
    {
      key: "outcome",
      header: "Desfecho",
      celula: (r) => (
        <Badge tone={r.outcome === "success" ? "success" : "danger"}>
          {r.outcome === "success" ? "Concluída" : "Recusada"}
        </Badge>
      ),
    },
    {
      key: "detalhe",
      header: "Antes e depois",
      rotuloOculto: true,
      celula: (r) => <Detalhe registro={r} />,
    },
  ];

  return (
    <Tabela
      titulo="Trilha de auditoria desta empresa"
      colunas={colunas}
      linhas={registros}
      chave={(r) => r.id}
      ocupado={carregando}
      filtrada={filtrada}
      vazio="Nenhuma ação registrada ainda nesta empresa."
      vazioFiltrado="Nenhuma ação corresponde a este filtro."
      filtros={
        <div className="flex flex-col gap-3">
          <form method="get" className="flex flex-wrap items-end gap-3">
            <label className="flex w-full min-w-0 flex-col gap-1 sm:w-auto">
              <span className="text-sm font-medium">Ação</span>
              <input
                type="search"
                name="action"
                defaultValue={filtro.action}
                placeholder="core.user"
                className="min-h-11 rounded-md border border-border-control bg-surface px-3 font-mono text-sm"
              />
            </label>
            <label className="flex w-full min-w-0 flex-col gap-1 sm:w-auto">
              <span className="text-sm font-medium">De</span>
              <input
                type="date"
                name="from"
                defaultValue={filtro.from}
                className="min-h-11 rounded-md border border-border-control bg-surface px-3"
              />
            </label>
            <label className="flex w-full min-w-0 flex-col gap-1 sm:w-auto">
              <span className="text-sm font-medium">Ate</span>
              <input
                type="date"
                name="to"
                defaultValue={filtro.to}
                className="min-h-11 rounded-md border border-border-control bg-surface px-3"
              />
            </label>
            <label className="flex w-full min-w-0 flex-col gap-1 sm:w-auto">
              <span className="text-sm font-medium">Desfecho</span>
              <select
                name="outcome"
                defaultValue={filtro.outcome}
                className="min-h-11 rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Todos</option>
                <option value="success">Concluídas</option>
                <option value="failure">Recusadas</option>
              </select>
            </label>
            <button
              type="submit"
              className="min-h-11 rounded-md border border-border-control px-4 font-semibold hover:bg-background"
            >
              Filtrar
            </button>
          </form>

          {/* Link, e nao botao: baixar arquivo e navegacao - funciona antes de o
              JavaScript carregar e permite abrir em outra aba. A exportação
              passa pelo Next, que e quem tem o cookie da sessao. */}
          <a
            href={`/auditoria/exportar${exportacao.size > 0 ? `?${exportacao.toString()}` : ""}`}
            className="inline-flex min-h-11 w-fit items-center rounded-md border border-border-control px-4 text-sm font-semibold hover:bg-background"
          >
            Exportar CSV {filtrada ? "deste filtro" : "completo"}
          </a>
        </div>
      }
      paginacao={{ page, pageSize, total, aoMudarPagina: irParaPagina }}
    />
  );
}

/**
 * O antes e o depois do registro.
 *
 * Em `<details>`, fechado: a trilha e uma lista longa e o conteudo de cada
 * mudanca so interessa quando alguem esta investigando aquela linha. Abrir
 * todas de uma vez transformaria a tela num muro de JSON.
 */
function Detalhe({ registro }: { readonly registro: AuditRecord }) {
  if (registro.before === null && registro.after === null) return <span>—</span>;

  return (
    <details className="max-w-full">
      <summary className="cursor-pointer text-sm text-text-muted">Ver</summary>
      <div className="mt-2 flex flex-col gap-2 text-xs">
        {registro.before === null ? null : <Bloco titulo="Antes" valor={registro.before} />}
        {registro.after === null ? null : <Bloco titulo="Depois" valor={registro.after} />}
      </div>
    </details>
  );
}

function Bloco({ titulo, valor }: { readonly titulo: string; readonly valor: unknown }) {
  return (
    <div>
      <p className="font-medium">{titulo}</p>
      {/* `overflow-x-auto` no proprio bloco: JSON de uma linha larga nao pode
          empurrar a pagina inteira para o lado em 360px. */}
      <pre className="max-w-full overflow-x-auto rounded-md bg-background p-2 font-mono">
        {JSON.stringify(valor, null, 2)}
      </pre>
    </div>
  );
}
