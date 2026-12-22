"use client";

import { useActionState } from "react";
import { Aviso, Button, Field } from "../../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../../lib/formulario";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

export function LimiteDaConta({
  customerId,
  limite,
  acao,
}: {
  readonly customerId: string;
  readonly limite: string;
  readonly acao: Acao;
}) {
  const [estado, enviar, gravando] = useActionState(acao, ESTADO_INICIAL);
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg">Limite do crediário</h2>
      <Aviso estado={estado} />
      <form action={enviar} className="flex flex-col gap-3">
        <input type="hidden" name="customerId" value={customerId} />
        <Field
          label="Pode dever até (R$)"
          name="creditLimit"
          inputMode="decimal"
          required
          defaultValue={String(Number(limite))}
          hint="Zero desliga o crediário deste cliente. O que ele já deve continua devido."
        />
        <div>
          <Button type="submit" busy={gravando}>
            Salvar limite
          </Button>
        </div>
      </form>
    </section>
  );
}

export function AcertoDaConta({
  customerId,
  acao,
}: {
  readonly customerId: string;
  readonly acao: Acao;
}) {
  const [estado, enviar, gravando] = useActionState(acao, ESTADO_INICIAL);
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg">Acerto manual</h2>
      <p className="text-sm text-text-muted">
        Para passar a caderneta de papel para o sistema, ou corrigir um engano. O motivo fica no
        extrato.
      </p>
      <Aviso estado={estado} />
      <form action={enviar} className="flex flex-col gap-3">
        <input type="hidden" name="customerId" value={customerId} />
        <fieldset className="flex flex-wrap gap-4">
          <legend className="sr-only">Sentido do acerto</legend>
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="sentido" value="divida" defaultChecked />
            <span>O cliente deve</span>
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="sentido" value="credito" />
            <span>A loja deve (crédito)</span>
          </label>
        </fieldset>
        <Field label="Valor (R$)" name="amount" inputMode="decimal" required />
        <Field label="Motivo" name="reason" required minLength={3} maxLength={200} />
        <div>
          <Button type="submit" busy={gravando}>
            Registrar acerto
          </Button>
        </div>
      </form>
    </section>
  );
}
