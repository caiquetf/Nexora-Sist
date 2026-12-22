"use client";

import { useState } from "react";
import { Button } from "../../../ui";
import { dinheiro, ROTULO_DA_FORMA, saldoLegivel, type ContaDoCliente } from "./tipos";

export { saldoLegivel };
import type { BuscarClientes } from "./cliente";

export type ConsultarConta = (
  customerId: string,
) => Promise<{ ok: true; conta: ContaDoCliente } | { ok: false; mensagem: string }>;

export type ReceberCrediario = (
  sessionId: string,
  recebimento: { customerId: string; amount: string; method: string },
) => Promise<{ ok: true; conta: ContaDoCliente } | { ok: false; mensagem: string }>;

export type DevolverParaCredito = (
  sessionId: string,
  troca: {
    customerId: string;
    returned: readonly {
      codigo: string;
      quantity: string;
      unitValue: string;
      defective: boolean;
    }[];
    notes?: string;
  },
) => Promise<
  { ok: true; credito: string; saldo: string } | { ok: false; mensagem: string; traceId?: string }
>;

/** O que o caixa precisa para troca, credito na loja e crediario. */
export interface AcoesDaConta {
  readonly consultar: ConsultarConta;
  readonly devolverParaCredito: DevolverParaCredito;
  /** Ausente, o operador nao tem permissao de receber crediario. */
  readonly receber?: ReceberCrediario;
}

/**
 * O cliente pagando o crediario no caixa. Busca o cliente pelo nome, mostra a
 * divida e recebe ate ela - o servidor recusa o que passar, e em dinheiro o
 * valor entra na gaveta.
 */
export function ReceberCrediarioNoCaixa({
  sessionId,
  moeda,
  buscarClientes,
  consultar,
  receber,
  aoConcluir,
}: {
  readonly sessionId: string;
  readonly moeda: string;
  readonly buscarClientes: BuscarClientes;
  readonly consultar: ConsultarConta;
  readonly receber: ReceberCrediario;
  readonly aoConcluir: (mensagem: string) => void;
}) {
  const [termo, setTermo] = useState("");
  const [achados, setAchados] = useState<readonly { id: string; nome: string }[] | null>(null);
  const [conta, setConta] = useState<ContaDoCliente | null>(null);
  const [valor, setValor] = useState("");
  const [forma, setForma] = useState("cash");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function buscar(): Promise<void> {
    if (termo.trim().length < 2) return;
    const r = await buscarClientes(termo.trim());
    if (!r.ok) {
      setErro(r.mensagem);
      return;
    }
    setErro(null);
    setAchados(r.clientes);
  }

  async function escolher(id: string): Promise<void> {
    const r = await consultar(id);
    if (!r.ok) {
      setErro(r.mensagem);
      return;
    }
    setErro(null);
    setConta(r.conta);
    setAchados(null);
    const divida = -Number(r.conta.saldo);
    setValor(divida > 0 ? divida.toFixed(2) : "");
  }

  async function confirmar(): Promise<void> {
    if (!conta) return;
    setOcupado(true);
    const r = await receber(sessionId, {
      customerId: conta.customerId,
      amount: valor.replace(",", "."),
      method: forma,
    });
    setOcupado(false);
    if (!r.ok) {
      setErro(r.mensagem);
      return;
    }
    aoConcluir(
      `Recebido ${dinheiro(valor.replace(",", "."), moeda)} de ${r.conta.nome}: agora ${saldoLegivel(r.conta, moeda)}.`,
    );
  }

  const deve = conta ? Number(conta.saldo) < 0 : false;

  return (
    <div className="flex flex-col gap-3">
      {erro ? (
        <p role="alert" className="rounded-md border border-danger p-3 text-sm">
          {erro}
        </p>
      ) : null}
      {conta ? (
        <>
          <p className="rounded-md bg-background p-3">
            <strong>{conta.nome}</strong> — {saldoLegivel(conta, moeda)}.
          </p>
          {deve ? (
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-sm">
                <span>Valor recebido</span>
                <input
                  inputMode="decimal"
                  value={valor}
                  onChange={(e) => setValor(e.target.value)}
                  className="min-h-11 w-32 rounded-md border border-border-control bg-surface px-2 text-right"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span>Forma</span>
                <select
                  value={forma}
                  onChange={(e) => setForma(e.target.value)}
                  className="min-h-11 rounded-md border border-border-control bg-surface px-3"
                >
                  {["cash", "pix", "debit", "credit"].map((f) => (
                    <option key={f} value={f}>
                      {ROTULO_DA_FORMA[f]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="ghost" onClick={() => setConta(null)}>
              Outro cliente
            </Button>
            {deve ? (
              <Button type="button" onClick={() => void confirmar()} disabled={ocupado || !valor}>
                {ocupado ? "Registrando…" : "Receber"}
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void buscar();
            }}
          >
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
              <span>Nome, CPF ou telefone do cliente</span>
              <input
                value={termo}
                onChange={(e) => setTermo(e.target.value)}
                autoComplete="off"
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              />
            </label>
            <Button type="submit" variant="secondary">
              Buscar
            </Button>
          </form>
          {achados ? (
            achados.length === 0 ? (
              <p className="text-sm text-text-muted">Nenhum cliente encontrado.</p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {achados.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => void escolher(c.id)}
                      className="min-h-11 w-full px-3 text-left hover:bg-background"
                    >
                      {c.nome}
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </>
      )}
    </div>
  );
}
