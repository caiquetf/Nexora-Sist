"use client";

import { Button } from "../../../ui";
import { dinheiro } from "./tipos";
import type { OrcamentoNaLista, OrcamentoParaPuxar } from "./acoes";

export type ListarOrcamentos = () => Promise<
  | { ok: true; orcamentos: readonly OrcamentoNaLista[]; total: number }
  | { ok: false; mensagem: string }
>;
export type PuxarOrcamento = (
  id: string,
) => Promise<{ ok: true; orcamento: OrcamentoParaPuxar } | { ok: false; mensagem: string }>;

export interface AcoesDeOrcamento {
  readonly listar: ListarOrcamentos;
  readonly puxar: PuxarOrcamento;
}

/**
 * Os orcamentos em aberto, para puxar para o caixa. Quando ha mais do que a
 * lista mostra, a tela DIZ que sao os mais recentes - e nao que o resto nao
 * existe (CLAUDE.md, defeito 3).
 */
export function ListaDeOrcamentos({
  orcamentos,
  total,
  carregando,
  mensagem,
  bloqueio,
  ocupado,
  moeda,
  aoPuxar,
}: {
  readonly orcamentos: readonly OrcamentoNaLista[];
  readonly total: number;
  readonly carregando: boolean;
  readonly mensagem: string | null;
  readonly bloqueio: string | null;
  readonly ocupado: boolean;
  readonly moeda: string;
  readonly aoPuxar: (id: string) => void;
}) {
  if (carregando) return <p className="text-sm text-text-muted">Carregando…</p>;
  return (
    <div className="flex flex-col gap-3">
      {mensagem ? (
        <p role="alert" className="rounded-md border border-danger p-3 text-sm">
          {mensagem}
        </p>
      ) : null}
      {bloqueio ? (
        <p className="rounded-md bg-background p-3 text-sm" role="status">
          {bloqueio}
        </p>
      ) : null}
      {orcamentos.length === 0 ? (
        <p className="text-sm text-text-muted">
          Nenhum orçamento em aberto. Monte um em Vendas → Orçamento rápido.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {orcamentos.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-3 p-3">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {o.numero} · {o.cliente}
                </span>
                <span className="block text-xs text-text-muted">
                  {new Date(o.emitidoEm).toLocaleString("pt-BR", {
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                </span>
              </span>
              <span className="font-semibold tabular-nums">{dinheiro(o.total, moeda)}</span>
              <Button
                type="button"
                variant="secondary"
                disabled={ocupado || bloqueio !== null}
                aria-label={`Puxar ${o.numero}`}
                onClick={() => aoPuxar(o.id)}
              >
                Puxar
              </Button>
            </li>
          ))}
        </ul>
      )}
      {total > orcamentos.length ? (
        <p className="text-xs text-text-muted">
          Mostrando os {orcamentos.length} mais recentes de {total} em aberto.
        </p>
      ) : null}
    </div>
  );
}
