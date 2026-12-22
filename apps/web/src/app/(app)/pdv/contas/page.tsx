import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../recusa";
import { dinheiro, type ContaDoCliente } from "../tipos";
import { buscarClientes } from "../../vendas/fidelidade/acoes";
import { AbrirConta } from "./abrir";

export const metadata: Metadata = { title: "Contas de clientes · NEXORA" };

/**
 * Credito na loja e crediario, cliente a cliente.
 *
 * A lista vem do servidor ja ordenada pelo saldo: quem mais deve primeiro. A
 * conta so existe para quem teve troca, crediario liberado ou acerto - o resto
 * dos clientes nao aparece, e nao tem por que aparecer.
 */
export default async function ContasPage() {
  await exigirSessao();
  const [contas, empresa] = await Promise.all([
    chamarApi<readonly ContaDoCliente[]>("/pos/accounts"),
    chamarApi<CompanySummary>("/companies/current"),
  ]);
  if (!contas.ok) {
    return (
      <SemAcesso
        titulo="Contas de clientes"
        mensagem={mensagemDeRecusa(
          contas.error.code,
          contas.error.message,
          "as contas de clientes",
        )}
        traceId={contas.error.traceId}
      />
    );
  }
  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";
  const devendo = contas.data.filter((c) => Number(c.saldo) < 0);
  const comCredito = contas.data.filter((c) => Number(c.saldo) > 0);
  const totalDevido = devendo.reduce((s, c) => s - Number(c.saldo), 0);
  const totalCredito = comCredito.reduce((s, c) => s + Number(c.saldo), 0);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Contas de clientes</h1>
        <p className="text-sm text-text-muted">
          O crédito na loja nasce das trocas; o crediário, das compras na caderneta. Para liberar o
          crediário de um cliente, abra a conta dele e defina o limite.
        </p>
      </header>
      <AbrirConta buscarClientes={buscarClientes} />
      <dl className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-border bg-surface p-4">
          <dt className="text-sm text-text-muted">A receber no crediário</dt>
          <dd className="text-2xl font-semibold">{dinheiro(totalDevido.toFixed(2), moeda)}</dd>
        </div>
        <div className="rounded-lg border border-border bg-surface p-4">
          <dt className="text-sm text-text-muted">Crédito na loja dos clientes</dt>
          <dd className="text-2xl font-semibold">{dinheiro(totalCredito.toFixed(2), moeda)}</dd>
        </div>
      </dl>
      {contas.data.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-6 text-center text-text-muted">
          Nenhuma conta ainda. A primeira aparece com a primeira troca que vira crédito.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-sm">
            <thead className="bg-background text-left">
              <tr>
                <th className="p-3">Cliente</th>
                <th className="p-3 text-right">Saldo</th>
                <th className="p-3 text-right">Limite do crediário</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {contas.data.map((c) => {
                const saldo = Number(c.saldo);
                return (
                  <tr key={c.customerId}>
                    <td className="p-3">
                      <Link href={`/pdv/contas/${c.customerId}`} className="underline">
                        {c.nome}
                      </Link>
                    </td>
                    <td
                      className={`p-3 text-right tabular-nums ${saldo < 0 ? "text-danger" : saldo > 0 ? "text-success" : ""}`}
                    >
                      {saldo < 0
                        ? `deve ${dinheiro(String(-saldo), moeda)}`
                        : saldo > 0
                          ? `crédito ${dinheiro(c.saldo, moeda)}`
                          : dinheiro("0", moeda)}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {Number(c.limite) > 0 ? dinheiro(c.limite, moeda) : "não liberado"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
