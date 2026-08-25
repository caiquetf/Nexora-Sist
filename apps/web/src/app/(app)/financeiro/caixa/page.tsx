import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../recusa";
import { dinheiro, type FluxoDeCaixa, type LinhaDoCaixa } from "../tipos";

export const metadata: Metadata = { title: "Fluxo de caixa · NEXORA" };

export default async function CaixaPage() {
  const [fluxo, empresa] = await Promise.all([
    chamarApi<FluxoDeCaixa>("/finance/cash-flow?porMes=true"),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!fluxo.ok) {
    return (
      <SemAcesso
        titulo="Fluxo de caixa"
        mensagem={mensagemDeRecusa(fluxo.error.code, fluxo.error.message, "o fluxo de caixa")}
        traceId={fluxo.error.traceId}
      />
    );
  }

  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl">Fluxo de caixa</h1>
        <p className="text-sm text-text-muted">
          O realizado vem das baixas — o dinheiro que de fato entrou e saiu. O previsto vem dos
          títulos em aberto, por vencimento.
        </p>
      </header>

      <Quadro
        titulo="Realizado"
        subtitulo="Baixas registradas"
        linhas={fluxo.data.realizado}
        total={fluxo.data.totalRealizado}
        moeda={moeda}
        vazio="Nenhuma baixa registrada ainda."
      />
      <Quadro
        titulo="Previsto"
        subtitulo="Títulos em aberto, por vencimento"
        linhas={fluxo.data.previsto}
        total={fluxo.data.totalPrevisto}
        moeda={moeda}
        vazio="Nenhum título em aberto."
      />
    </div>
  );
}

/**
 * Entradas e saídas SEPARADAS, e não só o saldo.
 *
 * "Saldo do mês: zero" esconde um mês em que entraram cem mil e saíram cem mil
 * — que é uma informação completamente diferente de um mês parado.
 */
function Quadro({
  titulo,
  subtitulo,
  linhas,
  total,
  moeda,
  vazio,
}: {
  readonly titulo: string;
  readonly subtitulo: string;
  readonly linhas: readonly LinhaDoCaixa[];
  readonly total: string;
  readonly moeda: string;
  readonly vazio: string;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg">{titulo}</h2>
        <p className="text-sm text-text-muted">{subtitulo}</p>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[28rem] border-collapse text-sm">
          <caption className="sr-only">
            {titulo}: {subtitulo}
          </caption>
          <thead>
            <tr className="border-b border-border bg-surface text-left">
              <th scope="col" className="p-3">
                Período
              </th>
              <th scope="col" className="p-3 text-right">
                Entradas
              </th>
              <th scope="col" className="p-3 text-right">
                Saídas
              </th>
              <th scope="col" className="p-3 text-right">
                Saldo
              </th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 ? (
              <tr>
                <td colSpan={4} className="p-4 text-center text-text-muted">
                  {vazio}
                </td>
              </tr>
            ) : (
              linhas.map((l) => (
                <tr key={l.periodo} className="border-b border-border last:border-0">
                  <td className="p-3">{l.periodo}</td>
                  <td className="nx-numeric p-3 text-right">{dinheiro(l.entradas, moeda)}</td>
                  <td className="nx-numeric p-3 text-right">{dinheiro(l.saidas, moeda)}</td>
                  <td
                    className={`nx-numeric p-3 text-right font-semibold ${
                      Number.parseFloat(l.saldo) < 0 ? "text-danger" : ""
                    }`}
                  >
                    {dinheiro(l.saldo, moeda)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border bg-surface font-semibold">
              <td className="p-3" colSpan={3}>
                Total
              </td>
              <td className="nx-numeric p-3 text-right">{dinheiro(total, moeda)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
