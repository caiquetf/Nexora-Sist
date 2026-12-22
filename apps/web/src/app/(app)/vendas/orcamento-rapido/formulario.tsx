"use client";

import { useRef, useState, useTransition } from "react";
import { Button } from "../../../../ui";
import { dinheiro } from "../../pdv/tipos";
import type { BuscarClientes } from "../../pdv/cliente";
import type { EntradaDoOrcamentoRapido, ProdutoDoOrcamento } from "./acoes";

interface Linha {
  readonly chave: string;
  readonly produto: ProdutoDoOrcamento;
  readonly quantity: string;
}

/**
 * O orcamento montado no celular, com o cliente no WhatsApp: nome e telefone
 * bastam. Campos grandes, uma coluna, e a lista de itens com o total.
 */
export function OrcamentoRapido({
  moeda,
  buscarClientes,
  consultarItem,
  criar,
}: {
  readonly moeda: string;
  readonly buscarClientes: BuscarClientes;
  readonly consultarItem: (
    codigo: string,
  ) => Promise<{ ok: true; produto: ProdutoDoOrcamento } | { ok: false; mensagem: string }>;
  readonly criar: (entrada: EntradaDoOrcamentoRapido) => Promise<{ ok: false; mensagem: string }>;
}) {
  const [modo, setModo] = useState<"novo" | "cadastrado">("novo");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [termo, setTermo] = useState("");
  const [achados, setAchados] = useState<readonly { id: string; nome: string }[] | null>(null);
  const [escolhido, setEscolhido] = useState<{ id: string; nome: string } | null>(null);
  const [linhas, setLinhas] = useState<readonly Linha[]>([]);
  const [observacao, setObservacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, iniciar] = useTransition();
  const campoDoCodigo = useRef<HTMLInputElement>(null);

  const total = linhas.reduce(
    (s, l) => s + Math.round(Number(l.produto.salePrice ?? 0) * 100 * (Number(l.quantity) || 0)),
    0,
  );

  async function adicionar(codigo: string): Promise<void> {
    const r = await consultarItem(codigo);
    if (!r.ok) {
      setErro(r.mensagem);
      return;
    }
    if (!r.produto.salePrice) {
      setErro(`${r.produto.sku} não tem preço de venda.`);
      return;
    }
    setErro(null);
    const produto = r.produto;
    setLinhas((atual) => {
      const existente = atual.find((l) => l.produto.id === produto.id);
      if (existente) {
        return atual.map((l) =>
          l === existente ? { ...l, quantity: String((Number(l.quantity) || 0) + 1) } : l,
        );
      }
      return [...atual, { chave: `${produto.id}-${atual.length}`, produto, quantity: "1" }];
    });
    campoDoCodigo.current?.focus();
  }

  function gerar(): void {
    setErro(null);
    const cliente = modo === "cadastrado" && escolhido ? { id: escolhido.id } : { nome, telefone };
    iniciar(async () => {
      // Sucesso redireciona para a folha de impressao; so volta aqui a recusa.
      const r = await criar({
        cliente,
        itens: linhas.map((l) => ({ productId: l.produto.id, quantity: l.quantity })),
        ...(observacao.trim() ? { observacao } : {}),
      });
      if (r && !r.ok) setErro(r.mensagem);
    });
  }

  const clientePronto =
    modo === "cadastrado" ? escolhido !== null : nome.trim().length >= 2 && telefone.trim() !== "";

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Cliente</h2>
        <fieldset className="flex flex-wrap gap-4">
          <legend className="sr-only">Quem é o cliente</legend>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="radio"
              name="modo"
              checked={modo === "novo"}
              onChange={() => setModo("novo")}
            />
            <span>Cliente novo</span>
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="radio"
              name="modo"
              checked={modo === "cadastrado"}
              onChange={() => setModo("cadastrado")}
            />
            <span>Já é cliente</span>
          </label>
        </fieldset>
        {modo === "novo" ? (
          <>
            <label className="flex flex-col gap-1 text-sm">
              <span>Nome</span>
              <input
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                autoComplete="off"
                className="min-h-12 rounded-md border border-border-control bg-surface px-3 text-base"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>Telefone (WhatsApp)</span>
              <input
                value={telefone}
                onChange={(e) => setTelefone(e.target.value)}
                inputMode="tel"
                autoComplete="off"
                placeholder="(11) 98765-4321"
                className="min-h-12 rounded-md border border-border-control bg-surface px-3 text-base"
              />
            </label>
          </>
        ) : escolhido ? (
          <p className="flex items-center justify-between gap-2">
            <strong>{escolhido.nome}</strong>
            <Button type="button" variant="ghost" onClick={() => setEscolhido(null)}>
              Trocar
            </Button>
          </p>
        ) : (
          <>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void buscarClientes(termo).then((r) => {
                  if (r.ok) setAchados(r.clientes);
                  else setErro(r.mensagem);
                });
              }}
            >
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
                <span>Nome, CPF ou telefone</span>
                <input
                  value={termo}
                  onChange={(e) => setTermo(e.target.value)}
                  autoComplete="off"
                  className="min-h-12 rounded-md border border-border-control bg-surface px-3 text-base"
                />
              </label>
              <Button type="submit" variant="secondary">
                Buscar
              </Button>
            </form>
            {achados ? (
              achados.length === 0 ? (
                <p className="text-sm text-text-muted">
                  Nada com esse termo. Tente parte do nome, ou cadastre como cliente novo.
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {achados.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => setEscolhido(c)}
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
      </section>

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Produtos</h2>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const campo = campoDoCodigo.current;
            if (!campo) return;
            void adicionar(campo.value);
            campo.value = "";
          }}
        >
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
            <span>Código do produto</span>
            <input
              ref={campoDoCodigo}
              autoComplete="off"
              className="min-h-12 rounded-md border border-border-control bg-surface px-3 font-mono text-base"
            />
          </label>
          <Button type="submit" variant="secondary">
            Adicionar
          </Button>
        </form>
        {linhas.length === 0 ? (
          <p className="text-sm text-text-muted">Nenhum produto ainda.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {linhas.map((l) => (
              <li key={l.chave} className="flex flex-wrap items-center gap-2 p-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{l.produto.name}</span>
                  <span className="block text-xs text-text-muted">
                    {dinheiro(l.produto.salePrice, moeda)} / {l.produto.unitCode}
                  </span>
                </span>
                <label className="flex items-center gap-1 text-sm">
                  <span className="text-text-muted">Qtd.</span>
                  <input
                    inputMode="decimal"
                    value={l.quantity}
                    aria-label={`Quantidade de ${l.produto.name}`}
                    onChange={(e) =>
                      setLinhas((atual) =>
                        atual.map((x) =>
                          x.chave === l.chave ? { ...x, quantity: e.target.value } : x,
                        ),
                      )
                    }
                    className="min-h-11 w-16 rounded-md border border-border-control bg-surface px-2 text-right"
                  />
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={`Tirar ${l.produto.name}`}
                  onClick={() => setLinhas((atual) => atual.filter((x) => x.chave !== l.chave))}
                >
                  <span aria-hidden="true">✕</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-right text-lg font-semibold" aria-label="Total do orçamento">
          Total: {dinheiro((total / 100).toFixed(2), moeda)}
        </p>
        <label className="flex flex-col gap-1 text-sm">
          <span>Observação (opcional)</span>
          <textarea
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
            rows={2}
            maxLength={2000}
            className="rounded-md border border-border-control bg-surface p-3"
          />
        </label>
      </section>

      {erro ? (
        <p role="alert" className="rounded-md border border-danger p-3 text-sm">
          {erro}
        </p>
      ) : null}

      <Button
        type="button"
        onClick={gerar}
        disabled={ocupado || linhas.length === 0 || !clientePronto}
      >
        {ocupado ? "Gerando…" : "Gerar orçamento"}
      </Button>
    </div>
  );
}
