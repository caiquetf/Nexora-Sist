"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "../../../../ui";
import { buscarProdutosDaNota, type ProdutoDaNota } from "../../compras/entrada/acoes";
import type { ModeloDeEtiqueta } from "../../../etiquetas/etiqueta";
import { MAXIMO_DE_ETIQUETAS, POR_FOLHA } from "../../../etiquetas/folha";
import { alterarNaFila, incluirNaFila, limparFila, removerDaFila } from "./acoes";
import { problemaDaLinha, type ItemDaFila, type RespostaDaFila } from "./tipos";

const soDigitos = (v: string, max: number) => v.replace(/\D/g, "").slice(0, max);

const reais = (v: string | null) =>
  v === null
    ? "—"
    : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function FilaDeEtiquetas({ inicial }: { readonly inicial: readonly ItemDaFila[] }) {
  const [itens, setItens] = useState(inicial);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  const [termo, setTermo] = useState("");
  const [quantidade, setQuantidade] = useState("1");
  // O tipo que vai para a impressora agora: a folha sai so com ele, como no
  // sistema anterior - cada tipo de etiqueta tem o proprio desenho.
  const [imprimir, setImprimir] = useState<ModeloDeEtiqueta>(
    inicial.some((i) => i.model === "produto") || !inicial.some((i) => i.model === "roupa")
      ? "produto"
      : "roupa",
  );
  const [achados, setAchados] = useState<readonly ProdutoDaNota[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  const [inicio, setInicio] = useState("1");
  const [confirmarLimpar, setConfirmarLimpar] = useState(false);

  function aplicar(r: RespostaDaFila): boolean {
    if (!r.ok) {
      setErro(r.mensagem);
      return false;
    }
    setErro(null);
    setItens(r.itens);
    return true;
  }

  function incluir(produto: ProdutoDaNota) {
    const qtd = Number(quantidade);
    if (!Number.isInteger(qtd) || qtd < 1) {
      setErro("A quantidade vai de 1 a 999.");
      return;
    }
    iniciar(async () => {
      // O tipo de etiqueta vem da ficha do produto.
      if (aplicar(await incluirNaFila([{ productId: produto.id, quantity: qtd }]))) {
        setAchados([]);
        setTermo("");
        setQuantidade("1");
        setAviso(`${produto.name}: ${qtd} na fila.`);
      }
    });
  }

  function procurar() {
    setAviso(null);
    iniciar(async () => {
      const r = await buscarProdutosDaNota(termo);
      if (!r.ok) {
        setErro(r.mensagem);
        return;
      }
      setErro(null);
      if (r.produtos.length === 1) {
        // Um so - o leitor bipou -: entra direto, como no balcao.
        incluir(r.produtos[0]!);
      } else if (r.produtos.length === 0) {
        setAchados([]);
        setAviso(`Nenhum produto com "${termo.trim()}".`);
      } else {
        setAchados(r.produtos);
      }
    });
  }

  const contar = (m: ModeloDeEtiqueta) =>
    itens
      .filter((i) => i.model === m && problemaDaLinha(i) === null)
      .reduce((n, i) => n + i.quantity, 0);
  const porTipo = { produto: contar("produto"), roupa: contar("roupa") };
  const total = porTipo[imprimir];
  const rotulo = { produto: "Produto", roupa: "Roupa" } as const;
  const posicao = Number(inicio);
  const inicioValido = Number.isInteger(posicao) && posicao >= 1 && posicao <= POR_FOLHA;
  const folhas = inicioValido && total > 0 ? Math.ceil((posicao - 1 + total) / POR_FOLHA) : 0;
  const demais = total > MAXIMO_DE_ETIQUETAS;

  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label="Incluir na fila"
        className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      >
        <form
          className="grid gap-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            procurar();
          }}
        >
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Produto
            <input
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              placeholder="Código, código de barras ou nome"
              autoFocus
              className="min-h-11 rounded-md border border-border-control bg-surface px-3"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Quantidade
            <input
              inputMode="numeric"
              value={quantidade}
              onChange={(e) => setQuantidade(soDigitos(e.target.value, 3))}
              className="min-h-11 rounded-md border border-border-control bg-surface px-3"
            />
          </label>
          <Button type="submit" disabled={pendente || termo.trim() === ""}>
            Incluir
          </Button>
        </form>
        {achados.length > 0 ? (
          <ul aria-label="Produtos encontrados" className="flex flex-col gap-1">
            {achados.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => incluir(p)}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md border border-border px-3 text-left hover:bg-background"
                >
                  <span>
                    {p.name} <span className="font-mono text-xs text-text-muted">{p.sku}</span>
                  </span>
                  <span>{reais(p.salePrice)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {aviso ? (
          <p role="status" className="text-sm text-text-muted">
            {aviso}
          </p>
        ) : null}
      </section>

      {erro ? (
        <p role="alert" className="text-danger">
          {erro}
        </p>
      ) : null}

      <section
        aria-label="Fila de etiquetas"
        className="rounded-lg border border-border bg-surface"
      >
        {itens.length === 0 ? (
          <p className="p-4 text-text-muted">
            A fila está vazia. Inclua produtos acima, ou mande da lista de produtos pelo botão
            Etiqueta.
          </p>
        ) : (
          <div>
            {/* No celular cada linha vira um bloco: seis colunas nao cabem em 360px. */}
            <table className="w-full text-sm">
              <thead className="hidden text-left text-text-muted sm:table-header-group">
                <tr>
                  <th className="p-2">Produto</th>
                  <th className="p-2">Cód. barras</th>
                  <th className="p-2 text-right">Preço</th>
                  <th className="p-2">Tam.</th>
                  <th className="p-2">Modelo</th>
                  <th className="p-2">Qtde</th>
                  <th className="p-2">
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {itens.map((item) => (
                  <LinhaDaFila
                    key={`${item.id}-${item.quantity}-${item.model}`}
                    item={item}
                    pendente={pendente}
                    aoMudar={(mudanca) =>
                      iniciar(async () => {
                        aplicar(await alterarNaFila(item.id, mudanca));
                      })
                    }
                    aoRemover={() =>
                      iniciar(async () => {
                        aplicar(await removerDaFila(item.id));
                      })
                    }
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {itens.length > 0 ? (
        <section
          aria-label="Imprimir"
          className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:flex-row sm:items-end sm:justify-between"
        >
          <div className="flex flex-wrap items-end gap-4">
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Imprimir etiquetas de</legend>
              <div className="flex gap-2">
                {(["produto", "roupa"] as const).map((m) => (
                  <label
                    key={m}
                    className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm ${
                      imprimir === m
                        ? "border-primary bg-background font-semibold"
                        : "border-border-control"
                    }`}
                  >
                    <input
                      type="radio"
                      name="imprimir"
                      value={m}
                      checked={imprimir === m}
                      onChange={() => {
                        setImprimir(m);
                        setConfirmarLimpar(false);
                      }}
                    />
                    {rotulo[m]} ({porTipo[m]})
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Começar na posição
              <input
                inputMode="numeric"
                value={inicio}
                onChange={(e) => setInicio(soDigitos(e.target.value, 2))}
                className="min-h-11 w-24 rounded-md border border-border-control bg-surface px-3"
              />
              <span className="text-xs font-normal text-text-muted">
                1 a {POR_FOLHA}, para usar o resto de uma folha
              </span>
            </label>
            <p className="text-sm" aria-live="polite">
              <strong>{total}</strong> etiqueta{total === 1 ? "" : "s"}
              {folhas > 0 ? `, ${folhas} folha${folhas === 1 ? "" : "s"}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {confirmarLimpar ? (
              <>
                <Button type="button" variant="secondary" onClick={() => setConfirmarLimpar(false)}>
                  Manter a fila
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled={pendente}
                  onClick={() =>
                    iniciar(async () => {
                      // So as do tipo que acabou de ser impresso: as do outro
                      // tipo continuam esperando a vez delas.
                      if (aplicar(await limparFila(imprimir))) setConfirmarLimpar(false);
                    })
                  }
                >
                  Sim, tirar da fila
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="secondary"
                disabled={!itens.some((i) => i.model === imprimir)}
                onClick={() => setConfirmarLimpar(true)}
              >
                Tirar da fila as de {rotulo[imprimir]}
              </Button>
            )}
            {total > 0 && inicioValido && !demais ? (
              <Link
                href={`/etiquetas?modelo=${imprimir}&inicio=${posicao}`}
                className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                Visualizar e imprimir
              </Link>
            ) : (
              <span className="self-center text-sm text-danger">
                {!inicioValido
                  ? `A posição vai de 1 a ${POR_FOLHA}.`
                  : demais
                    ? `No máximo ${MAXIMO_DE_ETIQUETAS} etiquetas (10 folhas) por vez.`
                    : `Nenhuma etiqueta de ${rotulo[imprimir]} na fila.`}
              </span>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function LinhaDaFila({
  item,
  pendente,
  aoMudar,
  aoRemover,
}: {
  readonly item: ItemDaFila;
  readonly pendente: boolean;
  readonly aoMudar: (m: { quantity?: number; model?: ModeloDeEtiqueta }) => void;
  readonly aoRemover: () => void;
}) {
  const [qtd, setQtd] = useState(String(item.quantity));
  const problema = problemaDaLinha(item);
  const salvarQuantidade = () => {
    const n = Number(qtd);
    if (Number.isInteger(n) && n >= 1 && n !== item.quantity) aoMudar({ quantity: n });
    else setQtd(String(item.quantity));
  };
  return (
    <tr
      aria-label={item.name}
      className="flex flex-wrap items-center gap-x-3 border-t border-border p-2 sm:table-row sm:p-0"
    >
      <td className="w-full sm:w-auto sm:p-2">
        <div className="font-medium">{item.name}</div>
        <div className="text-xs text-text-muted">
          <span className="font-mono">{item.sku}</span>
          {item.labelName !== item.name ? ` · na etiqueta: ${item.labelName}` : ""}
        </div>
        {problema ? <div className="text-xs text-danger">Não sai na folha: {problema}.</div> : null}
      </td>
      <td className="font-mono text-xs sm:p-2">{item.barcode ?? "—"}</td>
      <td className="sm:p-2 sm:text-right">{reais(item.salePrice)}</td>
      <td className="sm:p-2">{item.model === "roupa" ? `Tam. ${item.size ?? "—"}` : ""}</td>
      <td className="sm:p-2">
        <select
          aria-label={`Modelo de ${item.name}`}
          value={item.model}
          disabled={pendente}
          onChange={(e) => aoMudar({ model: e.target.value === "roupa" ? "roupa" : "produto" })}
          className="min-h-11 rounded-md border border-border-control bg-surface px-2"
        >
          <option value="produto">Produto</option>
          <option value="roupa">Roupa</option>
        </select>
      </td>
      <td className="sm:p-2">
        <input
          aria-label={`Quantidade de ${item.name}`}
          inputMode="numeric"
          value={qtd}
          disabled={pendente}
          onChange={(e) => setQtd(soDigitos(e.target.value, 3))}
          onBlur={salvarQuantidade}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              salvarQuantidade();
            }
          }}
          className="min-h-11 w-20 rounded-md border border-border-control bg-surface px-2"
        />
      </td>
      <td className="sm:p-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={pendente}
          aria-label={`Remover ${item.name}`}
          onClick={aoRemover}
        >
          Remover
        </Button>
      </td>
    </tr>
  );
}
