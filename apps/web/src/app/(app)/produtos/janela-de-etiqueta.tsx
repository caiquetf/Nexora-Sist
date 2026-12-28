"use client";

import { useState } from "react";
import { Button, Janela } from "../../../ui";
import type { ProdutoResumo } from "./tipos";

/**
 * Quantas etiquetas imprimir do produto selecionado.
 *
 * Um formulario GET para a folha (app/etiquetas): o link da folha e o pedido
 * inteiro, e ela funciona ate sem o JavaScript desta janela. Quantidade e
 * posicao so aceitam digitos aqui, e a folha confere de novo - o que vem pela
 * URL e entrada, venha de onde vier.
 */
export function JanelaDeEtiqueta({
  produto,
  aberta,
  aoFechar,
}: {
  readonly produto: ProdutoResumo;
  readonly aberta: boolean;
  readonly aoFechar: () => void;
}) {
  const [quantidade, setQuantidade] = useState("1");
  const [inicio, setInicio] = useState("1");
  const soDigitos = (v: string) => v.replace(/\D/g, "").slice(0, 3);

  return (
    <Janela titulo="Imprimir etiquetas" aberta={aberta} aoFechar={aoFechar}>
      <form action="/etiquetas" method="get" className="flex flex-col gap-4 p-4">
        <input type="hidden" name="produto" value={produto.id} />
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-text-muted">Produto</dt>
          <dd className="font-medium">{produto.name}</dd>
          <dt className="text-text-muted">Código</dt>
          <dd className="font-mono">{produto.sku}</dd>
          <dt className="text-text-muted">Código de barras</dt>
          <dd className="font-mono">{produto.barcode ?? "—"}</dd>
        </dl>

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Quantidade
            <input
              name="quantidade"
              inputMode="numeric"
              pattern="[0-9]*"
              required
              autoFocus
              value={quantidade}
              onChange={(e) => setQuantidade(soDigitos(e.target.value))}
              className="min-h-11 rounded-md border border-border-control bg-surface px-3 text-lg"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Começar na posição
            <input
              name="inicio"
              inputMode="numeric"
              pattern="[0-9]*"
              value={inicio}
              onChange={(e) => setInicio(soDigitos(e.target.value).slice(0, 2))}
              className="min-h-11 rounded-md border border-border-control bg-surface px-3"
            />
            <span className="text-xs font-normal text-text-muted">
              1 a 60, para usar o resto de uma folha
            </span>
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Modelo
            <select
              name="modelo"
              defaultValue="produto"
              className="min-h-11 rounded-md border border-border-control bg-surface px-3"
            >
              <option value="produto">Produto</option>
              <option value="roupa">Roupa (com tamanho)</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" disabled={quantidade === "" || Number(quantidade) < 1}>
            Gerar etiquetas
          </Button>
        </div>
      </form>
    </Janela>
  );
}
