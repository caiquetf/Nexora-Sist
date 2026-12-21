"use client";

import { useActionState } from "react";
import {
  Aviso,
  Badge,
  Button,
  Field,
  Tabela,
  type BadgeTone,
  type Coluna,
} from "../../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../../lib/formulario";
import {
  ROTULO_DE_MOVIMENTO,
  ROTULO_DE_ORIGEM,
  quantidadeLegivel,
  type LinhaDeSaldo,
  type LinhaDoHistorico,
} from "../../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

/** Entrada e saida com cores diferentes: e o que se le de relance na coluna. */
const TOM_DO_MOVIMENTO: Readonly<Record<string, BadgeTone>> = Object.freeze({
  in: "success",
  transfer_in: "info",
  adjust_in: "info",
  out: "warning",
  transfer_out: "info",
  adjust_out: "warning",
  loss: "danger",
});

export function Historico({
  productId,
  saldos,
  movimentos,
  podeGerenciar,
  definirLimites,
}: {
  readonly productId: string;
  readonly saldos: readonly LinhaDeSaldo[];
  readonly movimentos: readonly LinhaDoHistorico[];
  readonly podeGerenciar: boolean;
  readonly definirLimites: Acao;
}) {
  const [estado, acao, salvando] = useActionState(definirLimites, ESTADO_INICIAL);

  const colunasDeSaldo: readonly Coluna<LinhaDeSaldo>[] = [
    { key: "warehouse", header: "Depósito", celula: (l) => l.warehouseName },
    {
      key: "quantity",
      header: "Saldo",
      numerico: true,
      celula: (l) => `${quantidadeLegivel(l.quantity)} ${l.unitCode}`,
    },
    {
      key: "minimum",
      header: "Mínimo",
      numerico: true,
      celula: (l) => (l.minimum ? quantidadeLegivel(l.minimum) : "—"),
    },
    {
      key: "maximum",
      header: "Máximo",
      numerico: true,
      celula: (l) => (l.maximum ? quantidadeLegivel(l.maximum) : "—"),
    },
  ];

  const colunasDoHistorico: readonly Coluna<LinhaDoHistorico>[] = [
    {
      key: "occurredAt",
      header: "Quando",
      celula: (m) => new Date(m.occurredAt).toLocaleString("pt-BR"),
    },
    {
      key: "kind",
      header: "Movimento",
      celula: (m) => (
        <Badge tone={TOM_DO_MOVIMENTO[m.kind] ?? "neutral"}>
          {ROTULO_DE_MOVIMENTO[m.kind] ?? m.kind}
        </Badge>
      ),
    },
    {
      key: "quantity",
      header: "Quantidade",
      numerico: true,
      celula: (m) => quantidadeLegivel(m.quantity),
    },
    { key: "warehouse", header: "Depósito", celula: (m) => m.warehouseName },
    {
      key: "origin",
      header: "Origem",
      celula: (m) => (
        <span className="flex flex-col">
          <span>{ROTULO_DE_ORIGEM[m.origin] ?? m.origin}</span>
          {m.notes ? <span className="text-xs text-text-muted">{m.notes}</span> : null}
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Aviso estado={estado} />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg">Saldo por depósito</h2>
        <Tabela
          titulo="Saldo por depósito"
          colunas={colunasDeSaldo}
          linhas={saldos}
          chave={(l) => l.warehouseId}
          vazio="Este produto ainda não teve movimento."
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg">Histórico</h2>
        {/* O livro e append-only: nada aqui e editavel, e movimento errado se
            estorna com outro movimento. E por isso que esta lista responde "por
            que o saldo mudou" meses depois. */}
        <p className="text-sm text-text-muted">
          O histórico não se edita: movimento errado se estorna com outro movimento, e os dois ficam
          à vista.
        </p>
        <Tabela
          titulo="Movimentos do produto"
          colunas={colunasDoHistorico}
          linhas={movimentos}
          chave={(m) => m.id}
          vazio="Nenhum movimento ainda."
        />
      </section>

      {podeGerenciar && saldos.length > 0 ? (
        <form
          action={acao}
          className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
        >
          <h2 className="text-lg">Mínimo e máximo</h2>
          <p className="text-sm text-text-muted">
            É o mínimo que liga o alerta de reposição. Em branco, o produto não aparece na lista do
            que precisa comprar.
          </p>
          <input type="hidden" name="productId" value={productId} />

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Depósito" required error={estado.campos?.warehouseId}>
              {(controle) => (
                <select
                  {...controle}
                  name="warehouseId"
                  required
                  className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                >
                  {saldos.map((l) => (
                    <option key={l.warehouseId} value={l.warehouseId}>
                      {l.warehouseName}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field
              label="Mínimo"
              name="minimum"
              inputMode="decimal"
              error={estado.campos?.minimum}
            />
            <Field
              label="Máximo"
              name="maximum"
              inputMode="decimal"
              error={estado.campos?.maximum}
            />
          </div>

          <div>
            <Button type="submit" busy={salvando}>
              Salvar limites
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
