"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button } from "../../../ui";
import { dinheiro, quantidadeLegivel, type ProdutoNoBalcao } from "./tipos";

/** Um item devolvido na tela: o produto resolvido e o que o operador informou. */
export interface DevolvidoNaTela {
  readonly chave: string;
  readonly codigo: string;
  readonly produto: ProdutoNoBalcao;
  readonly quantity: string;
  /** O valor que o cliente pagou, por unidade. Comeca no preco de agora. */
  readonly unitValue: string;
  readonly defective: boolean;
}

/** Centavos inteiros, so para a PREVIA da tela; o credito que vale vem da API. */
function centavos(valor: string): number {
  const n = Number.parseFloat(valor);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function creditoEmCentavos(devolvidos: readonly DevolvidoNaTela[]): number {
  return devolvidos.reduce(
    (soma, d) => soma + Math.round(centavos(d.unitValue) * (Number(d.quantity) || 0)),
    0,
  );
}

type Aba = "devolvidos" | "levados" | "obs";

/**
 * A troca, como no sistema que a loja ja usa: cliente em cima, tres abas
 * (o que voltou, o que vai, observacao) e, embaixo, credito contra debito.
 *
 * O que o cliente LEVA e a propria venda da tela - a aba "Produtos levados"
 * bipa direto no cupom. Assim, ao receber, a troca e uma venda comum com o
 * credito do que voltou abatido, e nada precisa ser redigitado.
 */
export function JanelaDeTroca({
  cliente,
  devolvidos,
  aoMudarDevolvidos,
  notas,
  aoMudarNotas,
  levados,
  totalLevadoEmCentavos,
  consultarProduto,
  aoBiparLevado,
  aoReceber,
  aoGuardarCredito,
  aoDesfazer,
  temCliente,
  ocupado,
  moeda,
}: {
  /** O seletor de cliente do caixa, o mesmo do Receber. */
  readonly cliente: ReactNode;
  readonly devolvidos: readonly DevolvidoNaTela[];
  readonly aoMudarDevolvidos: (
    mudar: (atual: readonly DevolvidoNaTela[]) => readonly DevolvidoNaTela[],
  ) => void;
  readonly notas: string;
  readonly aoMudarNotas: (notas: string) => void;
  readonly levados: readonly { chave: string; nome: string; quantity: string; unitCode: string }[];
  readonly totalLevadoEmCentavos: number;
  readonly consultarProduto: (
    codigo: string,
  ) => Promise<{ ok: true; produto: ProdutoNoBalcao } | { ok: false; mensagem: string }>;
  readonly aoBiparLevado: (codigo: string) => void;
  readonly aoReceber: () => void;
  readonly aoGuardarCredito: () => void;
  readonly aoDesfazer: () => void;
  readonly temCliente: boolean;
  readonly ocupado: boolean;
  readonly moeda: string;
}) {
  const [aba, setAba] = useState<Aba>("devolvidos");
  const [erro, setErro] = useState<string | null>(null);
  const campoDevolvido = useRef<HTMLInputElement>(null);
  const campoLevado = useRef<HTMLInputElement>(null);

  const credito = creditoEmCentavos(devolvidos);
  const diferenca = credito - totalLevadoEmCentavos;
  const reais = (c: number) => dinheiro((c / 100).toFixed(2), moeda);

  async function biparDevolvido(codigo: string): Promise<void> {
    const limpo = codigo.trim();
    if (!limpo) return;
    const achado = await consultarProduto(limpo);
    if (!achado.ok) {
      setErro(achado.mensagem);
      return;
    }
    if (!achado.produto.salePrice) {
      setErro(`${achado.produto.sku} não tem preço de venda: não há como conferir a devolução.`);
      return;
    }
    setErro(null);
    const produto = achado.produto;
    aoMudarDevolvidos((atual) => [
      ...atual,
      {
        chave: `d-${Date.now()}-${atual.length}`,
        codigo: limpo,
        produto,
        quantity: produto.casasDaUnidade === 0 ? "1" : "",
        unitValue: Number(produto.salePrice).toFixed(2),
        defective: false,
      },
    ]);
    campoDevolvido.current?.focus();
  }

  const abas: readonly { id: Aba; rotulo: string }[] = [
    { id: "devolvidos", rotulo: `Produtos devolvidos (${devolvidos.length})` },
    { id: "levados", rotulo: `Produtos levados (${levados.length})` },
    { id: "obs", rotulo: "Observação" },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-lg border border-border">{cliente}</div>

      <div
        role="tablist"
        aria-label="Partes da troca"
        className="flex flex-wrap gap-1 border-b border-border"
      >
        {abas.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            id={`aba-${a.id}`}
            aria-selected={aba === a.id}
            aria-controls={`painel-${a.id}`}
            onClick={() => setAba(a.id)}
            className={`min-h-11 rounded-t-md px-3 text-sm ${
              aba === a.id
                ? "border border-b-0 border-border bg-surface font-semibold"
                : "text-text-muted hover:bg-background"
            }`}
          >
            {a.rotulo}
          </button>
        ))}
      </div>

      {erro ? (
        <p role="alert" className="rounded-md border border-danger p-3 text-sm">
          {erro}
        </p>
      ) : null}

      {aba === "devolvidos" ? (
        <div
          role="tabpanel"
          id="painel-devolvidos"
          aria-labelledby="aba-devolvidos"
          className="flex flex-col gap-3"
        >
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const campo = campoDevolvido.current;
              if (!campo) return;
              void biparDevolvido(campo.value);
              campo.value = "";
            }}
          >
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
              <span>Código do produto devolvido</span>
              <input
                ref={campoDevolvido}
                autoComplete="off"
                placeholder="Bipe ou digite o código e tecle Enter"
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3 font-mono"
              />
            </label>
            <Button type="submit" variant="secondary">
              Adicionar
            </Button>
          </form>
          {devolvidos.length === 0 ? (
            <p className="text-sm text-text-muted">Nenhum produto devolvido ainda.</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {devolvidos.map((d) => (
                <li key={d.chave} className="flex flex-wrap items-center gap-3 p-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{d.produto.name}</span>
                    <span className="block text-xs text-text-muted">
                      Preço de agora: {dinheiro(d.produto.salePrice, moeda)} — a devolução não passa
                      disso
                    </span>
                  </span>
                  <label className="flex items-center gap-1 text-sm">
                    <span className="text-text-muted">Qtd.</span>
                    <input
                      inputMode="decimal"
                      value={d.quantity}
                      aria-label={`Quantidade devolvida de ${d.produto.name}`}
                      onChange={(e) =>
                        aoMudarDevolvidos((atual) =>
                          atual.map((x) =>
                            x.chave === d.chave ? { ...x, quantity: e.target.value } : x,
                          ),
                        )
                      }
                      className="min-h-11 w-16 rounded-md border border-border-control bg-surface px-2 text-right"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-sm">
                    <span className="text-text-muted">Valor pago (un.)</span>
                    <input
                      inputMode="decimal"
                      value={d.unitValue}
                      aria-label={`Valor pago por ${d.produto.name}`}
                      onChange={(e) =>
                        aoMudarDevolvidos((atual) =>
                          atual.map((x) =>
                            x.chave === d.chave
                              ? { ...x, unitValue: e.target.value.replace(",", ".") }
                              : x,
                          ),
                        )
                      }
                      className="min-h-11 w-24 rounded-md border border-border-control bg-surface px-2 text-right"
                    />
                  </label>
                  <label className="flex min-h-11 items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      checked={d.defective}
                      onChange={(e) =>
                        aoMudarDevolvidos((atual) =>
                          atual.map((x) =>
                            x.chave === d.chave ? { ...x, defective: e.target.checked } : x,
                          ),
                        )
                      }
                    />
                    <span>Com defeito</span>
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Tirar ${d.produto.name} da devolução`}
                    onClick={() =>
                      aoMudarDevolvidos((atual) => atual.filter((x) => x.chave !== d.chave))
                    }
                  >
                    <span aria-hidden="true">✕</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-text-muted">
            O que voltou com defeito dá crédito ao cliente, mas não volta ao estoque para venda.
          </p>
        </div>
      ) : null}

      {aba === "levados" ? (
        <div
          role="tabpanel"
          id="painel-levados"
          aria-labelledby="aba-levados"
          className="flex flex-col gap-3"
        >
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const campo = campoLevado.current;
              if (!campo) return;
              aoBiparLevado(campo.value);
              campo.value = "";
            }}
          >
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
              <span>Código do produto que o cliente leva</span>
              <input
                ref={campoLevado}
                autoComplete="off"
                placeholder="Bipe ou digite o código e tecle Enter"
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3 font-mono"
              />
            </label>
            <Button type="submit" variant="secondary">
              Adicionar
            </Button>
          </form>
          {levados.length === 0 ? (
            <p className="text-sm text-text-muted">
              Nada ainda. Se o cliente não levar nada, o que voltou vira crédito na loja.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border text-sm">
              {levados.map((l) => (
                <li key={l.chave} className="flex justify-between gap-3 p-3">
                  <span>{l.nome}</span>
                  <span className="tabular-nums">
                    {quantidadeLegivel(l.quantity || "0")} {l.unitCode}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-text-muted">
            O que o cliente leva entra na venda da tela: dá para corrigir a quantidade lá.
          </p>
        </div>
      ) : null}

      {aba === "obs" ? (
        <div role="tabpanel" id="painel-obs" aria-labelledby="aba-obs">
          <label className="flex flex-col gap-1 text-sm">
            <span>Observação da troca (opcional)</span>
            <textarea
              value={notas}
              onChange={(e) => aoMudarNotas(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Ex.: tamanho errado, presente repetido"
              className="w-full rounded-md border border-border-control bg-surface p-3"
            />
          </label>
        </div>
      ) : null}

      <dl
        aria-label="Resumo da troca"
        className="grid grid-cols-3 gap-2 rounded-lg bg-background p-3 text-center"
      >
        <div>
          <dt className="text-xs text-text-muted">Crédito (voltou)</dt>
          <dd className="text-lg font-semibold tabular-nums text-success">{reais(credito)}</dd>
        </div>
        <div>
          <dt className="text-xs text-text-muted">Débito (leva)</dt>
          <dd className="text-lg font-semibold tabular-nums text-danger">
            {reais(totalLevadoEmCentavos)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-text-muted">Diferença</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {reais(Math.abs(diferenca))}{" "}
            <span className="text-xs font-normal">
              {diferenca > 0 ? "(crédito)" : diferenca < 0 ? "(a pagar)" : ""}
            </span>
          </dd>
        </div>
      </dl>

      {diferenca > 0 && !temCliente ? (
        <p className="rounded-md bg-background p-3 text-sm" role="status">
          Sobra crédito para o cliente: identifique o cliente para guardar o crédito na loja.
        </p>
      ) : null}

      <div className="flex flex-wrap justify-between gap-2">
        <Button type="button" variant="ghost" onClick={aoDesfazer}>
          Desfazer a troca
        </Button>
        {levados.length > 0 ? (
          <Button
            type="button"
            onClick={aoReceber}
            disabled={ocupado || devolvidos.length === 0 || (diferenca > 0 && !temCliente)}
          >
            Receber a troca
          </Button>
        ) : (
          <Button
            type="button"
            onClick={aoGuardarCredito}
            disabled={ocupado || devolvidos.length === 0 || !temCliente}
          >
            {ocupado ? "Registrando…" : "Guardar como crédito na loja"}
          </Button>
        )}
      </div>
    </div>
  );
}
