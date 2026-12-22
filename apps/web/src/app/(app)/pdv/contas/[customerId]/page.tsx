import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../../lib/acoes";
import { exigirSessao } from "../../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../../recusa";
import { acertarConta, definirLimiteDaConta } from "../../acoes";
import {
  dinheiro,
  ROTULO_DA_FORMA,
  ROTULO_DO_LANCAMENTO,
  saldoLegivel,
  type ContaDoCliente,
} from "../../tipos";
import { AcertoDaConta, LimiteDaConta } from "./formularios";

export const metadata: Metadata = { title: "Conta do cliente · NEXORA" };

interface Lancamento {
  readonly id: string;
  readonly kind: string;
  readonly amount: string;
  readonly method: string | null;
  readonly reason: string | null;
  readonly occurredAt: string;
}

export default async function ContaDoClientePage({
  params,
}: {
  readonly params: Promise<{ customerId: string }>;
}) {
  const { customerId } = await params;
  await exigirSessao();
  const [conta, extrato, empresa] = await Promise.all([
    chamarApi<ContaDoCliente>(`/pos/accounts/${customerId}`),
    chamarApi<readonly Lancamento[]>(`/pos/accounts/${customerId}/entries`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);
  if (!conta.ok || !extrato.ok) {
    const erro = !conta.ok ? conta.error : !extrato.ok ? extrato.error : null;
    return (
      <SemAcesso
        titulo="Conta do cliente"
        mensagem={mensagemDeRecusa(erro!.code, erro!.message, "a conta do cliente")}
        traceId={erro!.traceId}
      />
    );
  }
  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";
  const c = conta.data;

  return (
    <div className="flex flex-col gap-4">
      <p>
        <Link href="/pdv/contas" className="text-sm underline">
          ← Contas de clientes
        </Link>
      </p>
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">{c.nome}</h1>
        <p className="text-lg">{saldoLegivel(c, moeda)}</p>
        <p className="text-sm text-text-muted">
          {Number(c.limite) > 0
            ? `Crediário liberado até ${dinheiro(c.limite, moeda)}; cabe mais ${dinheiro(c.crediarioDisponivel, moeda)}.`
            : "Crediário não liberado: o caixa não oferece a caderneta para este cliente."}
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-2">
        <LimiteDaConta customerId={c.customerId} limite={c.limite} acao={definirLimiteDaConta} />
        <AcertoDaConta customerId={c.customerId} acao={acertarConta} />
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg">Extrato</h2>
        {extrato.data.length === 0 ? (
          <p className="text-sm text-text-muted">Nenhum lançamento.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-sm">
              <thead className="bg-background text-left">
                <tr>
                  <th className="p-3">Quando</th>
                  <th className="p-3">O quê</th>
                  <th className="p-3 text-right">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {extrato.data.map((l) => {
                  const valor = Number(l.amount);
                  return (
                    <tr key={l.id}>
                      <td className="p-3 whitespace-nowrap">
                        {new Date(l.occurredAt).toLocaleString("pt-BR", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </td>
                      <td className="p-3">
                        {ROTULO_DO_LANCAMENTO[l.kind] ?? l.kind}
                        {l.method ? ` (${ROTULO_DA_FORMA[l.method] ?? l.method})` : ""}
                        {l.reason ? ` — ${l.reason}` : ""}
                      </td>
                      <td
                        className={`p-3 text-right tabular-nums ${valor < 0 ? "text-danger" : "text-success"}`}
                      >
                        {valor < 0 ? "− " : "+ "}
                        {dinheiro(String(Math.abs(valor)), moeda)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-text-muted">
          + aumenta o crédito ou abate a dívida; − usa o crédito ou aumenta a dívida. Lançamento não
          se apaga: um erro se corrige com um acerto ao contrário, e os dois ficam no extrato.
        </p>
      </section>
    </div>
  );
}
