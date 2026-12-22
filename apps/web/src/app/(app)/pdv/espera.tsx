"use client";

import { useState } from "react";
import { Button, Field } from "../../../ui";
import { quantidadeLegivel } from "./tipos";
import type { VendaEmEspera } from "./acoes";

export type ListarEmEspera = (
  terminalId: string,
) => Promise<{ ok: true; vendas: readonly VendaEmEspera[] } | { ok: false; mensagem: string }>;
export type GuardarEmEspera = (
  terminalId: string,
  venda: {
    readonly label?: string;
    readonly customerId?: string;
    readonly customerName?: string;
    readonly items: readonly { codigo: string; quantity: string }[];
  },
) => Promise<{ ok: true } | { ok: false; mensagem: string }>;
export type RetomarEmEspera = (
  id: string,
) => Promise<{ ok: true; venda: VendaEmEspera } | { ok: false; mensagem: string }>;

/** O que o caixa precisa para guardar e retomar. Ausente, sem permissao de vender. */
export interface AcoesDeEspera {
  readonly terminalId: string;
  readonly listar: ListarEmEspera;
  readonly guardar: GuardarEmEspera;
  readonly retomar: RetomarEmEspera;
}

/**
 * A confirmacao de colocar a venda em espera.
 *
 * O nome e opcional de proposito: com fila no caixa, ninguem para para
 * cadastrar cliente. Ele so serve para o operador reconhecer a venda na lista
 * ("moça da vela"), e com o cliente ja identificado a lista mostra o nome dele.
 */
export function ConfirmarEspera({
  itens,
  cliente,
  ocupado,
  aoConfirmar,
  aoVoltar,
}: {
  readonly itens: number;
  readonly cliente: string | null;
  readonly ocupado: boolean;
  readonly aoConfirmar: (rotulo: string) => void;
  readonly aoVoltar: () => void;
}) {
  const [rotulo, setRotulo] = useState("");
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        aoConfirmar(rotulo);
      }}
    >
      <p>
        Deseja realmente colocar esta venda em espera?{" "}
        {itens === 1 ? "O item fica guardado" : `Os ${itens} itens ficam guardados`}
        {cliente ? ` com o cliente ${cliente}` : ""}, e o caixa fica livre para o próximo. Nada é
        cobrado nem sai do estoque até a venda ser retomada e recebida.
      </p>
      <Field label="Nome para lembrar (opcional)">
        {(controle) => (
          <input
            {...controle}
            value={rotulo}
            onChange={(e) => setRotulo(e.target.value)}
            maxLength={80}
            placeholder="Ex.: senhora da vela"
            autoComplete="off"
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          />
        )}
      </Field>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={aoVoltar}>
          Voltar para a venda
        </Button>
        <Button type="submit" disabled={ocupado}>
          {ocupado ? "Guardando…" : "Colocar em espera"}
        </Button>
      </div>
    </form>
  );
}

/** A lista das vendas em espera do caixa, a mais antiga primeiro. */
export function ListaDeEspera({
  vendas,
  carregando,
  mensagem,
  bloqueio,
  ocupado,
  aoRetomar,
}: {
  readonly vendas: readonly VendaEmEspera[];
  readonly carregando: boolean;
  readonly mensagem: string | null;
  /** Por que nao da para retomar agora (ha venda na tela), ou null. */
  readonly bloqueio: string | null;
  readonly ocupado: boolean;
  readonly aoRetomar: (venda: VendaEmEspera) => void;
}) {
  if (carregando) return <p className="text-sm text-text-muted">Carregando…</p>;
  return (
    <div className="flex flex-col gap-3">
      {mensagem ? (
        <p role="alert" className="rounded-md border border-danger p-3 text-sm">
          {mensagem}
        </p>
      ) : null}
      {bloqueio ? <p className="rounded-md bg-background p-3 text-sm">{bloqueio}</p> : null}
      {vendas.length === 0 ? (
        <p className="p-4 text-center text-sm text-text-muted">Nenhuma venda em espera.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {vendas.map((v) => {
            const titulo = v.customerName ?? v.label ?? "Venda sem nome";
            const pecas = v.items.reduce((soma, i) => soma + (Number(i.quantity) || 0), 0);
            return (
              <li key={v.id} className="flex flex-wrap items-center gap-3 p-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{titulo}</span>
                  <span className="block text-xs text-text-muted">
                    {v.customerName && v.label ? `${v.label} · ` : ""}
                    {v.items.length === 1 ? "1 produto" : `${v.items.length} produtos`} (
                    {quantidadeLegivel(String(pecas))} un.) · guardada às{" "}
                    {new Date(v.createdAt).toLocaleTimeString("pt-BR", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </span>
                <Button
                  type="button"
                  onClick={() => aoRetomar(v)}
                  disabled={ocupado || bloqueio !== null}
                  aria-label={`Retomar ${titulo}`}
                >
                  Retomar
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
