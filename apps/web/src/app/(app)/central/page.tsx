import type { Metadata } from "next";
import Link from "next/link";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { Badge } from "../../../ui";
import { TabelaDeCobrancas } from "./formularios";
import { SITUACAO, mensagemDeRecusa, reais, validade, type Painel } from "./tipos";

export const metadata: Metadata = { title: "Central de Licenças · NEXORA" };

/**
 * O painel de quem vende o NEXORA: quanto ha a receber, quem esta vencendo, e
 * quem ainda nao recebeu licenca.
 */
export default async function CentralPage() {
  const [sessao, painel] = await Promise.all([
    exigirSessao(),
    chamarApi<Painel>("/central/dashboard"),
  ]);
  if (!painel.ok) {
    return (
      <SemAcesso
        titulo="Central de Licenças"
        mensagem={mensagemDeRecusa(painel.error.code, painel.error.message)}
        traceId={painel.error.traceId}
      />
    );
  }
  const p = painel.data;
  const cartoes = [
    { rotulo: "A receber", valor: reais(p.openAmount) },
    {
      rotulo: "Vencido",
      valor: reais(p.overdueAmount),
      nota: p.overdueCount === 1 ? "1 cobrança" : `${p.overdueCount} cobranças`,
      alerta: p.overdueCount > 0,
    },
    { rotulo: "Recebido no mês", valor: reais(p.receivedThisMonth) },
    { rotulo: "Clientes ativos", valor: String(p.activeClients) },
  ];

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl">Central de Licenças</h1>
          <p className="text-sm text-text-muted">
            Clientes, licenças e cobranças de quem usa o NEXORA.
          </p>
        </div>
        {pode(sessao, "central.license.manage") ? (
          <Link
            href="/central/clientes?novo=1"
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            Novo cliente
          </Link>
        ) : null}
      </header>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Resumo">
        {cartoes.map((c) => (
          <div
            key={c.rotulo}
            className={`rounded-lg border bg-surface p-4 ${c.alerta ? "border-danger" : "border-border"}`}
          >
            <p className="text-sm text-text-muted">{c.rotulo}</p>
            <p className="text-2xl tabular-nums">{c.valor}</p>
            {c.nota ? <p className="text-sm text-text-muted">{c.nota}</p> : null}
          </div>
        ))}
      </section>

      <section className="flex flex-wrap gap-2" aria-label="Computadores por situação">
        {(Object.keys(SITUACAO) as (keyof typeof SITUACAO)[]).map((s) => (
          <Badge key={s} tone={SITUACAO[s].tom}>
            {SITUACAO[s].rotulo}: {p.installations[s]}
          </Badge>
        ))}
      </section>

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Precisa de atenção</h2>
        {p.attention.length === 0 ? (
          <p className="mt-2 text-sm text-text-muted">
            Nenhum computador vencendo, vencido ou sem licença.
          </p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-border">
            {p.attention.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <Link
                    href={`/central/instalacoes/${m.id}`}
                    className="font-medium hover:underline"
                  >
                    {m.clientName}
                  </Link>{" "}
                  <span className="font-mono text-sm text-text-muted">{m.code}</span>
                  {m.label ? <span className="text-sm text-text-muted"> · {m.label}</span> : null}
                  <span className="block text-sm text-text-muted">{validade(m.lastLicense)}</span>
                </span>
                <Badge tone={SITUACAO[m.situation].tom}>{SITUACAO[m.situation].rotulo}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>

      <TabelaDeCobrancas
        titulo="Cobranças vencidas"
        cobrancas={p.overdueCharges}
        podeMexer={pode(sessao, "central.license.manage")}
        vazio="Nenhuma cobrança vencida."
      />
    </div>
  );
}
