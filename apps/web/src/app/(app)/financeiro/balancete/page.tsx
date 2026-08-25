import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../recusa";
import { ROTULO_DA_NATUREZA, dinheiro, type Balancete } from "../tipos";

export const metadata: Metadata = { title: "Balancete · NEXORA" };

export default async function BalancetePage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const de = primeiro(params.de) ?? "";
  const ate = primeiro(params.ate) ?? "";

  const consulta = new URLSearchParams();
  if (de) consulta.set("de", de);
  if (ate) consulta.set("ate", ate);

  const [balancete, empresa] = await Promise.all([
    chamarApi<Balancete>(`/finance/trial-balance?${consulta.toString()}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!balancete.ok) {
    return (
      <SemAcesso
        titulo="Balancete"
        mensagem={mensagemDeRecusa(balancete.error.code, balancete.error.message, "o balancete")}
        traceId={balancete.error.traceId}
      />
    );
  }

  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";
  const fecha = Number.parseFloat(balancete.data.diferenca) === 0;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">Balancete</h1>

      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-muted">De</span>
          <input
            type="date"
            name="de"
            defaultValue={de}
            className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-44"
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-muted">Até</span>
          <input
            type="date"
            name="ate"
            defaultValue={ate}
            className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-44"
          />
        </label>
        <button
          type="submit"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
        >
          Ver
        </button>
        {de || ate ? (
          <Link
            href="/financeiro/balancete"
            className="min-h-11 self-center text-sm hover:underline"
          >
            Limpar
          </Link>
        ) : null}
      </form>

      {/* O fechamento em ZERO é a garantia da fase, e aparece em primeiro
          lugar: quem abre o balancete quer saber isso antes de qualquer linha. */}
      <p
        role="status"
        className={
          fecha
            ? "rounded-lg border border-success bg-success p-3 text-sm text-success-foreground"
            : "rounded-lg border border-danger bg-danger p-3 text-sm text-danger-foreground"
        }
      >
        {fecha
          ? "O balancete fecha: débitos e créditos são iguais."
          : `O balancete NÃO fecha: diferença de ${dinheiro(balancete.data.diferenca, moeda)}. Rode o diagnóstico do Financeiro.`}
      </p>

      {/* A tabela rola dentro do próprio contêiner: em 360px ela não cabe, e
          o que não pode é a PÁGINA rolar de lado. */}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[36rem] border-collapse text-sm">
          <caption className="sr-only">Saldos por conta contábil</caption>
          <thead>
            <tr className="border-b border-border bg-surface text-left">
              <th scope="col" className="p-3">
                Conta
              </th>
              <th scope="col" className="p-3">
                Natureza
              </th>
              <th scope="col" className="p-3 text-right">
                Débitos
              </th>
              <th scope="col" className="p-3 text-right">
                Créditos
              </th>
              <th scope="col" className="p-3 text-right">
                Saldo
              </th>
            </tr>
          </thead>
          <tbody>
            {balancete.data.linhas.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-4 text-center text-text-muted">
                  Nenhum lançamento no período.
                </td>
              </tr>
            ) : (
              balancete.data.linhas.map((l) => (
                <tr key={l.accountId} className="border-b border-border last:border-0">
                  <td className="p-3">
                    <span className="font-mono text-xs text-text-muted">{l.code}</span> {l.name}
                  </td>
                  <td className="p-3">{ROTULO_DA_NATUREZA[l.kind] ?? l.kind}</td>
                  <td className="nx-numeric p-3 text-right">{dinheiro(l.debitos, moeda)}</td>
                  <td className="nx-numeric p-3 text-right">{dinheiro(l.creditos, moeda)}</td>
                  <td className="nx-numeric p-3 text-right font-semibold">
                    {dinheiro(l.saldo, moeda)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border bg-surface font-semibold">
              <td className="p-3" colSpan={2}>
                Total
              </td>
              <td className="nx-numeric p-3 text-right">
                {dinheiro(balancete.data.totalDebito, moeda)}
              </td>
              <td className="nx-numeric p-3 text-right">
                {dinheiro(balancete.data.totalCredito, moeda)}
              </td>
              <td className="nx-numeric p-3 text-right">
                {dinheiro(balancete.data.diferenca, moeda)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
