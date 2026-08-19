import type { Metadata } from "next";
import type { AuditPage } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { SemAcesso } from "../../../shell/sem-acesso";
import { ListaDeAuditoria, type FiltroDeAuditoria } from "./lista";

export const metadata: Metadata = { title: "Auditoria · NEXORA" };

/**
 * Trilha de auditoria.
 *
 * Responde "quem fez o que, quando e a partir de onde". E de NEGOCIO, distinta
 * do log tecnico: vai para tabela, nunca e apagada automaticamente, e a
 * retencao e politica do cliente - nao deste sistema.
 */
export default async function AuditoriaPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filtro: FiltroDeAuditoria = {
    action: primeiro(params.action) ?? "",
    outcome: primeiro(params.outcome) ?? "",
    from: primeiro(params.from) ?? "",
    to: primeiro(params.to) ?? "",
  };
  const page = Math.max(1, Number.parseInt(primeiro(params.page) ?? "1", 10) || 1);

  const consulta = new URLSearchParams({ page: String(page) });
  if (filtro.action) consulta.set("action", filtro.action);
  if (filtro.outcome) consulta.set("outcome", filtro.outcome);
  // O campo de data devolve `2026-08-19`; a API espera um instante. O dia
  // informado entra INTEIRO no periodo: sem a hora final, filtrar "ate hoje"
  // esconderia tudo o que aconteceu hoje.
  if (filtro.from) consulta.set("from", `${filtro.from}T00:00:00.000Z`);
  if (filtro.to) consulta.set("to", `${filtro.to}T23:59:59.999Z`);

  const trilha = await chamarApi<AuditPage>(`/audit?${consulta.toString()}`);

  if (!trilha.ok) {
    return (
      <SemAcesso
        titulo="Auditoria"
        mensagem={
          trilha.error.code === "PERMISSION_DENIED"
            ? "Voce nao tem permissao para ver a trilha desta empresa."
            : trilha.error.message
        }
        traceId={trilha.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Auditoria</h1>
        <p className="text-sm text-text-muted">
          Quem fez o que, quando e a partir de onde. A trilha nunca e apagada pelo sistema.
        </p>
      </header>

      <ListaDeAuditoria
        registros={trilha.data.items}
        total={trilha.data.total}
        page={trilha.data.page}
        pageSize={trilha.data.pageSize}
        filtro={filtro}
      />
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
