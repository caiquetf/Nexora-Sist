import Link from "next/link";
import type { Metadata } from "next";
import type { BranchSummary, CompanySummary, TenancySeats } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { Badge } from "../../../ui";
import { SemAcesso } from "../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../lib/listas";
import { ListasIncompletas } from "../../../shell/listas-incompletas";
import { atualizarEmpresa } from "./acoes";
import { DadosDaEmpresa } from "./dados";
import { ListaDeFiliais } from "./filiais";

export const metadata: Metadata = { title: "Empresa · NEXORA" };

/**
 * Empresa e filiais.
 *
 * Uma tela so, e nao duas: filial nao existe fora de uma empresa, e quem entra
 * aqui costuma vir conferir as duas coisas - o cadastro fiscal e onde a operacao
 * acontece.
 */
export default async function EmpresaPage() {
  const [sessao, empresa, filiais, assentos] = await Promise.all([
    exigirSessao(),
    chamarApi<CompanySummary>("/companies/current"),
    // Inclui as inativas: filial desligada continua existindo, e some da tela
    // justamente quem precisa reativa-la.
    chamarApi<readonly BranchSummary[]>("/companies/current/branches?includeInactive=true"),
    chamarApi<TenancySeats>("/companies/seats"),
  ]);

  if (!empresa.ok) {
    return (
      <SemAcesso
        titulo="Empresa"
        mensagem={
          empresa.error.code === "PERMISSION_DENIED"
            ? "Você não tem permissão para ver os dados desta empresa."
            : empresa.error.message
        }
        traceId={empresa.error.traceId}
      />
    );
  }

  const podeGerenciar = pode(sessao, "core.company.manage");
  const podeExportar = pode(sessao, "core.data.export");

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <h1 className="text-2xl">{empresa.data.tradeName ?? empresa.data.legalName}</h1>
        <div className="rounded-lg border border-border bg-surface p-4">
          <DadosDaEmpresa
            empresa={empresa.data}
            acao={atualizarEmpresa}
            somenteLeitura={!podeGerenciar}
          />
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl">Filiais</h2>
            {assentos.ok ? <TetoDeFiliais assentos={assentos.data} /> : null}
          </div>
          {podeGerenciar ? (
            <Link
              href="/empresa/filiais/nova"
              className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              Nova filial
            </Link>
          ) : null}
        </header>

        {/* A falha nao vira lista vazia: "nenhuma filial" levaria a cadastrar
            de novo uma que existe - e a gastar um assento da licenca nela. */}
        {filiais.ok ? (
          <ListaDeFiliais filiais={filiais.data} podeGerenciar={podeGerenciar} />
        ) : (
          <ListasIncompletas falhas={listasQueFalharam({ "a lista de filiais": filiais })} />
        )}
      </section>

      {podeExportar ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl">Seus dados</h2>
          <div className="rounded-lg border border-border bg-surface p-4">
            <p className="text-sm text-text-muted">
              Todos os dados desta empresa, em formato aberto (NDJSON: uma linha JSON por registro).
              Funciona em qualquer estado da licença - os dados são seus.
            </p>
            <p className="mt-2 text-sm text-text-muted">
              Senhas e tokens de sessao ficam de fora de proposito: num arquivo que circula, eles
              serviriam apenas a quem quisesse entrar no lugar de alguem.
            </p>
            <a
              href="/empresa/exportar"
              className="mt-4 inline-flex min-h-11 items-center rounded-md border border-border-control px-4 text-sm font-semibold hover:bg-background"
            >
              Exportar todos os dados
            </a>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/**
 * Teto de filiais da licenca.
 *
 * Conta NESTA empresa, e nao somado na instalacao: o teto vale por empresa
 * (LICENSING.md 7), e mostrar o total da instalacao aqui faria a pessoa achar
 * que as filiais da outra empresa consomem o espaco desta.
 */
function TetoDeFiliais({ assentos }: { readonly assentos: TenancySeats }) {
  const { used, limit } = assentos.branches;
  if (limit === null) return <Badge tone="neutral">{used} filiais · sem limite</Badge>;
  return (
    <Badge tone={used >= limit ? "warning" : "neutral"}>
      <span className="nx-numeric">
        {used}/{limit}
      </span>
      <span className="ml-1">{used >= limit ? "filiais — teto atingido" : "filiais"}</span>
    </Badge>
  );
}
