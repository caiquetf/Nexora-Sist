"use client";

import { useState, useTransition } from "react";
import { Badge, Button } from "../../../ui";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";
import type { CartaoDoCliente } from "../vendas/fidelidade/tipos";

export type BuscarClientes = (
  termo: string,
) => Promise<
  | { ok: true; clientes: readonly { id: string; nome: string; documento: string | null }[] }
  | { ok: false; mensagem: string }
>;
export type ConsultarCartao = (
  customerId: string,
) => Promise<{ ok: true; cartao: CartaoDoCliente } | { ok: false; mensagem: string }>;

export interface ClienteIdentificado {
  readonly id: string;
  readonly nome: string;
  readonly cartao: CartaoDoCliente | null;
}

/**
 * Identificar o cliente no caixa: e o que faz a compra virar selo, e o que
 * permite usar o premio. Sem cliente, a venda vai para o consumidor padrao e
 * nao junta selo - o consumidor padrao e de todo mundo.
 *
 * A busca mostra poucos resultados de proposito, e quando nao acha diz para
 * refinar o termo: afirmar "cliente nao cadastrado" por uma janela de busca e
 * o defeito que este repositorio ja pagou tres vezes (CLAUDE.md, defeito 3).
 */
export function ClienteDoCupom({
  cliente,
  aoEscolher,
  buscarClientes,
  consultarCartao,
  aoErrar,
}: {
  readonly cliente: ClienteIdentificado | null;
  readonly aoEscolher: (cliente: ClienteIdentificado | null) => void;
  readonly buscarClientes: BuscarClientes;
  readonly consultarCartao: ConsultarCartao;
  readonly aoErrar: (estado: EstadoDeFormulario) => void;
}) {
  const [termo, setTermo] = useState("");
  const [achados, setAchados] = useState<
    readonly { id: string; nome: string; documento: string | null }[] | null
  >(null);
  const [ocupado, iniciar] = useTransition();

  function buscar(): void {
    iniciar(async () => {
      const r = await buscarClientes(termo);
      if (!r.ok) {
        aoErrar({ ok: false, mensagem: r.mensagem, traceId: TRACE_LOCAL });
        return;
      }
      setAchados(r.clientes);
    });
  }

  function escolher(id: string, nome: string): void {
    iniciar(async () => {
      const r = await consultarCartao(id);
      // Sem o cartao (modulo, permissao), o cliente ainda e identificado: a
      // venda sai no nome dele, e so o selo fica sem previa.
      aoEscolher({ id, nome, cartao: r.ok ? r.cartao : null });
      setAchados(null);
      setTermo("");
    });
  }

  if (cliente) {
    const c = cliente.cartao;
    return (
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
        <span className="font-medium">{cliente.nome}</span>
        {c && c.programa.isActive ? (
          <span className="flex items-center gap-2 text-sm" aria-label="Selos do cartão">
            {c.stamps} de {c.programa.stampsForReward} selos
            {c.premioDisponivel ? <Badge tone="success">prêmio disponível</Badge> : null}
          </span>
        ) : null}
        <Button type="button" variant="ghost" onClick={() => aoEscolher(null)}>
          Trocar cliente
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 border-b border-border p-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
          <span>Cliente (cartão fidelidade)</span>
          <input
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                buscar();
              }
            }}
            placeholder="Nome ou CPF"
            className="min-h-11 rounded-md border border-border-control bg-surface px-3"
          />
        </label>
        <Button type="button" variant="secondary" onClick={buscar} busy={ocupado}>
          Buscar
        </Button>
      </div>
      {achados === null ? (
        <p className="text-sm text-text-muted">
          Sem cliente, a venda vai para o consumidor padrão e não ganha selo.
        </p>
      ) : achados.length === 0 ? (
        <p className="text-sm text-text-muted">
          Nenhum cliente encontrado com &quot;{termo}&quot;. Tente o nome completo ou o CPF.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {achados.map((a) => (
            <li key={a.id}>
              <Button type="button" variant="ghost" onClick={() => escolher(a.id, a.nome)}>
                {a.nome}
                {a.documento ? <span className="text-text-muted"> · {a.documento}</span> : null}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
