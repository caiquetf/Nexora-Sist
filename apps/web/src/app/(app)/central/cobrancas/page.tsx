import type { Metadata } from "next";
import Link from "next/link";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { TabelaDeCobrancas } from "../formularios";
import {
  SITUACAO_DA_COBRANCA,
  mensagemDeRecusa,
  type Cobranca,
  type SituacaoDaCobranca,
} from "../tipos";

export const metadata: Metadata = { title: "Cobranças · Central de Licenças" };

const FILTROS: readonly (SituacaoDaCobranca | "todas")[] = [
  "overdue",
  "open",
  "paid",
  "canceled",
  "todas",
];

export default async function CobrancasPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const bruto = Array.isArray(params.situacao) ? params.situacao[0] : params.situacao;
  // Valor fora da lista cai em "todas", e nao vai para a API como filtro
  // desconhecido: a tela mostraria "nenhuma cobranca" para um erro de URL.
  const filtro = FILTROS.includes(bruto as SituacaoDaCobranca)
    ? (bruto as SituacaoDaCobranca | "todas")
    : "todas";

  const [sessao, lista] = await Promise.all([
    exigirSessao(),
    chamarApi<Cobranca[]>(`/central/charges${filtro === "todas" ? "" : `?status=${filtro}`}`),
  ]);
  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Cobranças"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message)}
        traceId={lista.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-2xl">Cobranças</h1>
        <p className="text-sm text-text-muted">
          Para lançar uma cobrança, abra o cliente. Aqui você acompanha e dá baixa.
        </p>
      </header>
      <nav aria-label="Filtrar cobranças" className="flex flex-wrap gap-2">
        {FILTROS.map((f) => (
          <Link
            key={f}
            href={f === "todas" ? "/central/cobrancas" : `/central/cobrancas?situacao=${f}`}
            aria-current={f === filtro ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-md border px-4 ${
              f === filtro ? "border-primary font-semibold" : "border-border-control"
            }`}
          >
            {f === "todas" ? "Todas" : SITUACAO_DA_COBRANCA[f].rotulo}
          </Link>
        ))}
      </nav>
      <TabelaDeCobrancas
        cobrancas={lista.data}
        podeMexer={pode(sessao, "central.license.manage")}
        vazio="Nenhuma cobrança nesta situação."
      />
    </div>
  );
}
