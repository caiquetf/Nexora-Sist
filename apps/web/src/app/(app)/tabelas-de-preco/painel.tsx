"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Aviso, Badge, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";
import { rotuloDoAjuste, type TabelaDePreco } from "./tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

export function PainelDeTabelas({
  tabelas,
  podeGerenciar,
  criar,
}: {
  readonly tabelas: readonly TabelaDePreco[];
  readonly podeGerenciar: boolean;
  readonly criar: Acao;
}) {
  const [estado, acao, criando] = useActionState(criar, ESTADO_INICIAL);

  return (
    <div className="flex flex-col gap-6">
      <Aviso estado={estado} />

      {tabelas.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">
          Nenhuma tabela ainda. Sem tabela, todo cliente compra pelo preço de venda do produto.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {tabelas.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-4"
            >
              <span className="flex flex-col">
                <span className="flex items-center gap-2">
                  <Link href={`/tabelas-de-preco/${t.id}`} className="font-medium hover:underline">
                    {t.name}
                  </Link>
                  {t.isActive ? null : <Badge tone="warning">desativada</Badge>}
                </span>
                <span className="text-sm text-text-muted">
                  {rotuloDoAjuste(t.adjustmentPercent)}
                </span>
              </span>
              <span className="text-sm text-text-muted">
                {t.itemCount} preço{t.itemCount === 1 ? "" : "s"} fixo{t.itemCount === 1 ? "" : "s"}{" "}
                · {t.customerCount} cliente{t.customerCount === 1 ? "" : "s"}
              </span>
            </li>
          ))}
        </ul>
      )}

      {podeGerenciar ? (
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">Nova tabela</h2>
          <form action={acao} className="flex flex-wrap items-end gap-3">
            <Field
              label="Nome"
              name="name"
              required
              hint="Por exemplo: Paróquias, Revenda."
              error={estado.campos?.name}
            />
            <Field
              label="Ajuste sobre o preço de venda (%)"
              name="adjustmentPercent"
              inputMode="decimal"
              defaultValue="0"
              hint="-10 é dez por cento abaixo. Use ponto: -7.5"
              error={estado.campos?.adjustmentPercent}
            />
            <Button type="submit" busy={criando}>
              Criar
            </Button>
          </form>
        </section>
      ) : null}
    </div>
  );
}
