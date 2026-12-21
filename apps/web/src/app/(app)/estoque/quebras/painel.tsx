"use client";

import { useActionState } from "react";
import { Aviso, Badge, Button, Field, Tabela, type Coluna } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import {
  quantidadeLegivel,
  type DepositoResumo,
  type LinhaDeQuebra,
  type RelatorioDeQuebras,
} from "../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

function moedaLegivel(valor: string, moeda: string): string {
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(numero);
}

function dataLegivel(valor: string): string {
  return new Date(valor).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function PainelDeQuebras({
  relatorio,
  depositos,
  deposito,
  moeda,
  podeRegistrar,
  registrar,
}: {
  readonly relatorio: RelatorioDeQuebras;
  readonly depositos: readonly DepositoResumo[];
  readonly deposito: string;
  readonly moeda: string;
  readonly podeRegistrar: boolean;
  readonly registrar: Acao;
}) {
  const [estado, acao, registrando] = useActionState(registrar, ESTADO_INICIAL);
  const padrao = depositos.find((d) => d.isDefault)?.id ?? depositos[0]?.id ?? "";

  const colunas: readonly Coluna<LinhaDeQuebra>[] = [
    { key: "quando", header: "Quando", celula: (l) => dataLegivel(l.occurredAt) },
    {
      key: "produto",
      header: "Produto",
      celula: (l) => (
        <span className="flex flex-col">
          <span>{l.productName}</span>
          <span className="font-mono text-xs text-text-muted">{l.sku}</span>
        </span>
      ),
    },
    { key: "deposito", header: "Depósito", celula: (l) => l.warehouseName },
    { key: "qtd", header: "Qtd.", celula: (l) => quantidadeLegivel(l.quantity) },
    { key: "custo", header: "Custo", celula: (l) => moedaLegivel(l.total, moeda) },
    {
      key: "motivo",
      header: "Motivo",
      celula: (l) => (
        <span className="flex flex-wrap items-center gap-2">
          <span>{l.reason}</span>
          {/* Estornada continua na lista, marcada: sumir com ela esconderia
              que alguem lancou e desfez - e isso tambem e informacao. */}
          {l.reversed ? <Badge tone="neutral">Estornada</Badge> : null}
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Aviso estado={estado} />

      {podeRegistrar ? (
        <form
          action={acao}
          className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
        >
          <h2 className="text-lg">Registrar quebra</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              label="Código ou código de barras"
              name="productCode"
              required
              mono
              hint="Bipe a etiqueta da peça."
              error={estado.campos?.productCode ?? estado.campos?.productId}
            />
            <Field label="Depósito" required error={estado.campos?.warehouseId}>
              {(controle) => (
                <select
                  {...controle}
                  name="warehouseId"
                  required
                  defaultValue={padrao}
                  className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                >
                  {depositos.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field
              label="Quantidade"
              name="quantity"
              required
              inputMode="decimal"
              defaultValue="1"
              error={estado.campos?.quantity}
            />
          </div>
          <Field
            label="O que aconteceu"
            name="reason"
            required
            hint="Ex.: caiu da prateleira; chegou com a mão lascada."
            error={estado.campos?.reason}
          />
          <div>
            <Button type="submit" disabled={registrando}>
              {registrando ? "Registrando…" : "Registrar quebra"}
            </Button>
          </div>
        </form>
      ) : null}

      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-text-muted">De</span>
          <input
            type="date"
            name="from"
            defaultValue={relatorio.from}
            className="min-h-11 rounded-md border border-border-control bg-surface px-3"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-text-muted">Até</span>
          <input
            type="date"
            name="to"
            defaultValue={relatorio.to}
            className="min-h-11 rounded-md border border-border-control bg-surface px-3"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-text-muted">Depósito</span>
          <select
            name="warehouseId"
            defaultValue={deposito}
            className="min-h-11 rounded-md border border-border-control bg-surface px-3"
          >
            <option value="">Todos</option>
            {depositos.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} — {d.name}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="secondary">
          Filtrar
        </Button>
      </form>

      <p className="text-sm">
        No período: <strong>{quantidadeLegivel(relatorio.totalQuantity)}</strong> peça(s),{" "}
        <strong>{moedaLegivel(relatorio.totalCost, moeda)}</strong> de custo perdido.
      </p>

      <Tabela
        titulo="Quebras do período"
        colunas={colunas}
        linhas={relatorio.items}
        chave={(l) => l.id}
        vazio="Nenhuma quebra no período."
      />
    </div>
  );
}
