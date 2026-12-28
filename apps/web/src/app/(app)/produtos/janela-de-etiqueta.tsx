"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button, Janela } from "../../../ui";
import type { ModeloDeEtiqueta } from "../../etiquetas/etiqueta";
import { incluirNaFila } from "./etiquetas/acoes";
import type { ProdutoResumo } from "./tipos";

/**
 * Manda o produto selecionado para a fila de etiquetas (Cadastros >
 * Etiquetas), como o "Lancar etiquetas" do sistema anterior: aqui so se diz
 * quantas, e a impressao junta a fila inteira numa folha so.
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
  const [modelo, setModelo] = useState<ModeloDeEtiqueta>("produto");
  const [resultado, setResultado] = useState<
    { ok: true; texto: string } | { ok: false; texto: string } | null
  >(null);
  const [pendente, iniciar] = useTransition();
  const qtd = Number(quantidade);
  const valida = quantidade !== "" && Number.isInteger(qtd) && qtd >= 1;

  const fechar = () => {
    setResultado(null);
    setQuantidade("1");
    aoFechar();
  };

  return (
    <Janela titulo="Lançar etiquetas" aberta={aberta} aoFechar={fechar}>
      <form
        className="flex flex-col gap-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valida) return;
          iniciar(async () => {
            const r = await incluirNaFila([
              { productId: produto.id, quantity: qtd, model: modelo },
            ]);
            setResultado(
              r.ok
                ? {
                    ok: true,
                    texto: `${qtd} etiqueta${qtd > 1 ? "s" : ""} de ${produto.name} na fila.`,
                  }
                : { ok: false, texto: r.mensagem },
            );
          });
        }}
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-text-muted">Produto</dt>
          <dd className="font-medium">{produto.name}</dd>
          <dt className="text-text-muted">Código</dt>
          <dd className="font-mono">{produto.sku}</dd>
          <dt className="text-text-muted">Código de barras</dt>
          <dd className="font-mono">{produto.barcode ?? "—"}</dd>
        </dl>

        {resultado?.ok ? (
          <p role="status" className="font-medium text-success">
            {resultado.texto}
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Quantidade
              <input
                inputMode="numeric"
                pattern="[0-9]*"
                required
                autoFocus
                value={quantidade}
                onChange={(e) => setQuantidade(e.target.value.replace(/\D/g, "").slice(0, 3))}
                className="min-h-11 rounded-md border border-border-control bg-surface px-3 text-lg"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Modelo
              <select
                value={modelo}
                onChange={(e) => setModelo(e.target.value === "roupa" ? "roupa" : "produto")}
                className="min-h-11 rounded-md border border-border-control bg-surface px-3"
              >
                <option value="produto">Produto</option>
                <option value="roupa">Roupa (com tamanho)</option>
              </select>
            </label>
          </div>
        )}
        {resultado && !resultado.ok ? (
          <p role="alert" className="text-danger">
            {resultado.texto}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          {resultado?.ok ? (
            <>
              <Button type="button" variant="secondary" onClick={fechar}>
                Fechar
              </Button>
              <Link
                href="/produtos/etiquetas"
                className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
              >
                Ir para Etiquetas
              </Link>
            </>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={fechar}>
                Cancelar
              </Button>
              <Button type="submit" disabled={!valida || pendente} busy={pendente}>
                Mandar para a fila
              </Button>
            </>
          )}
        </div>
      </form>
    </Janela>
  );
}
