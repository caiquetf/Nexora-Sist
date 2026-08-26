import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../../lib/acoes";
import { SemAcesso } from "../../../../../shell/sem-acesso";
import { Badge } from "../../../../../ui";
import { mensagemDeRecusa } from "../../recusa";
import { dinheiro, ROTULO_DA_FORMA, ROTULO_DO_MOVIMENTO, type SessaoDetalhe } from "../../tipos";

export const metadata: Metadata = { title: "Conferência do caixa · NEXORA" };

/**
 * A ficha do turno: a conferência, os movimentos e como cada venda foi paga.
 *
 * Do turno FECHADO, os valores vêm gravados — são o fato daquele fechamento.
 * Refazer a conta na leitura daria outro número se qualquer coisa fosse
 * corrigida depois, e a conferência que o operador assinou deixaria de existir.
 */
export default async function CaixaPage({
  params,
}: {
  readonly params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  const [detalhe, empresa] = await Promise.all([
    chamarApi<SessaoDetalhe>(`/pos/sessions/${sessionId}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!detalhe.ok) {
    return (
      <SemAcesso
        titulo="Caixa"
        mensagem={mensagemDeRecusa(detalhe.error.code, detalhe.error.message, "este caixa")}
        traceId={detalhe.error.traceId}
      />
    );
  }

  const sessao = detalhe.data;
  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";
  const diferenca = sessao.conferencia.diferenca;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl">Caixa {sessao.number}</h1>
          <p className="text-sm text-text-muted">
            {sessao.terminalName} · aberto em {new Date(sessao.openedAt).toLocaleString("pt-BR")}
            {sessao.closedAt
              ? ` · fechado em ${new Date(sessao.closedAt).toLocaleString("pt-BR")}`
              : ""}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {sessao.status === "open" ? (
            <Badge tone="success">Aberto</Badge>
          ) : (
            <Badge tone="neutral">Fechado</Badge>
          )}
          <Link href="/pdv/caixas" className="min-h-11 self-center text-sm hover:underline">
            Voltar
          </Link>
        </div>
      </header>

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Conferência</h2>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Linha rotulo="Fundo de troco" valor={sessao.conferencia.abertura} moeda={moeda} />
          <Linha
            rotulo="Vendas em dinheiro"
            valor={sessao.conferencia.vendasEmEspecie}
            moeda={moeda}
          />
          <Linha rotulo="Suprimentos" valor={sessao.conferencia.suprimentos} moeda={moeda} />
          <Linha rotulo="Sangrias" valor={sessao.conferencia.sangrias} moeda={moeda} />
          <Linha rotulo="Trocos devolvidos" valor={sessao.conferencia.trocos} moeda={moeda} />
          <Linha
            rotulo="Esperado na gaveta"
            valor={sessao.conferencia.esperado}
            moeda={moeda}
            destaque
          />
          <Linha rotulo="Contado" valor={sessao.conferencia.contado} moeda={moeda} destaque />
          <div>
            <dt className="text-sm text-text-muted">Diferença</dt>
            {/* Rotulo proprio: "Diferença" aparece tambem na justificativa e no
                texto explicativo, e quem usa leitor de tela precisa saber QUAL
                numero esta ouvindo. O teste de navegador usa o mesmo rotulo. */}
            <dd
              aria-label="Diferença apurada"
              className={`text-xl ${
                diferenca !== null && Number.parseFloat(diferenca) !== 0
                  ? "font-semibold text-danger"
                  : ""
              }`}
            >
              {dinheiro(diferenca, moeda)}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-sm text-text-muted">
          Vendas em cartão, pix e vale somam {dinheiro(sessao.conferencia.vendasEletronicas, moeda)}{" "}
          e <strong>não entram na conferência</strong>: esse dinheiro entra pelo banco, e não pela
          gaveta.
        </p>
        {sessao.differenceReason ? (
          <p className="mt-2 rounded-md border border-border p-3 text-sm">
            <span className="text-text-muted">Justificativa: </span>
            {sessao.differenceReason}
          </p>
        ) : null}
      </section>

      <section className="rounded-lg border border-border bg-surface">
        <h2 className="border-b border-border p-3 text-lg">Movimentos da gaveta</h2>
        {sessao.movimentos.length === 0 ? (
          <p className="p-4 text-sm text-text-muted">Nenhuma sangria nem suprimento neste turno.</p>
        ) : (
          <ul className="divide-y divide-border">
            {sessao.movimentos.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 p-3">
                <Badge tone={m.kind === "withdrawal" ? "warning" : "info"}>
                  {ROTULO_DO_MOVIMENTO[m.kind]}
                </Badge>
                <span className="min-w-0 flex-1">{m.reason}</span>
                <span className="text-xs text-text-muted">
                  {new Date(m.occurredAt).toLocaleString("pt-BR")}
                </span>
                <span className="font-medium">{dinheiro(m.amount, moeda)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-lg border border-border bg-surface">
        <h2 className="border-b border-border p-3 text-lg">Pagamentos</h2>
        {sessao.pagamentos.length === 0 ? (
          <p className="p-4 text-sm text-text-muted">Nenhuma venda neste turno.</p>
        ) : (
          <ul className="divide-y divide-border">
            {sessao.pagamentos.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 p-3">
                <Link href={`/vendas/${p.saleId}`} className="font-mono text-xs hover:underline">
                  venda
                </Link>
                <span className="min-w-0 flex-1">{ROTULO_DA_FORMA[p.method] ?? p.method}</span>
                {Number.parseFloat(p.changeAmount) > 0 ? (
                  <span className="text-sm text-text-muted">
                    troco {dinheiro(p.changeAmount, moeda)}
                  </span>
                ) : null}
                <span className="text-xs text-text-muted">
                  {new Date(p.occurredAt).toLocaleString("pt-BR")}
                </span>
                <span className="font-medium">{dinheiro(p.amount, moeda)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Linha({
  rotulo,
  valor,
  moeda,
  destaque = false,
}: {
  readonly rotulo: string;
  readonly valor: string | null;
  readonly moeda: string;
  readonly destaque?: boolean;
}) {
  return (
    <div>
      <dt className="text-sm text-text-muted">{rotulo}</dt>
      <dd className={destaque ? "text-xl" : "text-lg"}>{dinheiro(valor, moeda)}</dd>
    </div>
  );
}
