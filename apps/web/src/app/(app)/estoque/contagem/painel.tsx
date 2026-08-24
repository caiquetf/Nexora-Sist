"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Aviso, Badge, Button, Field, Tabela, type BadgeTone, type Coluna } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import type { ContagemResumo, DepositoResumo } from "../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

const SITUACAO: Readonly<Record<string, { rotulo: string; tom: BadgeTone }>> = Object.freeze({
  open: { rotulo: "Aberta", tom: "info" },
  closed: { rotulo: "Fechada", tom: "success" },
  cancelled: { rotulo: "Cancelada", tom: "neutral" },
});

export function PainelDeContagens({
  contagens,
  depositos,
  podeContar,
  abrir,
}: {
  readonly contagens: readonly ContagemResumo[];
  readonly depositos: readonly DepositoResumo[];
  readonly podeContar: boolean;
  readonly abrir: Acao;
}) {
  const [estado, acao, abrindo] = useActionState(abrir, ESTADO_INICIAL);
  const nomeDoDeposito = new Map(depositos.map((d) => [d.id, `${d.code} — ${d.name}`]));

  const colunas: readonly Coluna<ContagemResumo>[] = [
    {
      key: "warehouse",
      header: "Depósito",
      celula: (c) => (
        <Link href={`/estoque/contagem/${c.id}`} className="font-medium hover:underline">
          {nomeDoDeposito.get(c.warehouseId) ?? "—"}
        </Link>
      ),
    },
    {
      key: "startedAt",
      header: "Iniciada",
      celula: (c) => new Date(c.startedAt).toLocaleString("pt-BR"),
    },
    {
      key: "status",
      header: "Situação",
      celula: (c) => {
        const situacao = SITUACAO[c.status] ?? { rotulo: c.status, tom: "neutral" as BadgeTone };
        return <Badge tone={situacao.tom}>{situacao.rotulo}</Badge>;
      },
    },
    { key: "notes", header: "Observação", celula: (c) => c.notes ?? "—" },
  ];

  const comContagemAberta = new Set(
    contagens.filter((c) => c.status === "open").map((c) => c.warehouseId),
  );
  const disponiveis = depositos.filter((d) => d.isActive && !comContagemAberta.has(d.id));

  return (
    <div className="flex flex-col gap-4">
      <Aviso estado={estado} />

      <Tabela
        titulo="Contagens de inventário"
        colunas={colunas}
        linhas={contagens}
        chave={(c) => c.id}
        vazio="Nenhuma contagem ainda."
      />

      {podeContar ? (
        <form
          action={acao}
          className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
        >
          <h2 className="text-lg">Abrir contagem</h2>
          {/* Uma por deposito: duas contagens simultaneas do mesmo deposito
              produzem ajustes que se cancelam, e ninguem entende o resultado. */}
          <p className="text-sm text-text-muted">
            Uma contagem aberta por depósito. O depósito que já tem contagem em andamento não
            aparece na lista.
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Depósito" required error={estado.campos?.warehouseId}>
              {(controle) => (
                <select
                  {...controle}
                  name="warehouseId"
                  required
                  className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                >
                  <option value="">Escolha</option>
                  {disponiveis.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Observação" name="notes" error={estado.campos?.notes} />
          </div>

          <div>
            <Button type="submit" busy={abrindo} disabled={disponiveis.length === 0}>
              Abrir contagem
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
