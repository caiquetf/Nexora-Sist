"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { BranchSummary } from "@nexora/contracts";
import { Aviso, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";
import { EmitenteFiscal } from "./emitente";

/**
 * Cadastro de filial.
 *
 * O codigo so existe na criacao. Ele entra na numeração dos documentos emitidos
 * pela filial, e a numeracao e sem lacuna por exigencia fiscal: trocar o codigo
 * depois quebraria a sequencia ja emitida, que e justamente o que a numeracao
 * proprietaria deste sistema existe para garantir.
 */
export function FormularioDeFilial({
  acao,
  filial,
}: {
  readonly acao: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
  readonly filial?: BranchSummary;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);
  const edicao = filial !== undefined;

  return (
    <form action={enviar} className="flex max-w-3xl flex-col gap-4">
      {filial ? <input type="hidden" name="branchId" value={filial.id} /> : null}

      <Aviso estado={estado} />

      <Field
        label="Código"
        error={estado.campos?.code}
        hint={
          edicao
            ? "O código entra na numeração dos documentos já emitidos e não muda."
            : "Curto e estável. Entra na numeração dos documentos desta filial."
        }
        required={!edicao}
      >
        {(props) => (
          <input
            {...props}
            name="code"
            defaultValue={filial?.code ?? ""}
            maxLength={16}
            disabled={edicao}
            className="min-h-11 w-40 rounded-md border border-border-control bg-surface px-3 font-mono disabled:opacity-60"
          />
        )}
      </Field>

      <Field label="Nome" error={estado.campos?.name} required>
        {(props) => (
          <input
            {...props}
            name="name"
            defaultValue={filial?.name ?? ""}
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          />
        )}
      </Field>

      <Field
        label="CNPJ / CPF"
        error={estado.campos?.document}
        hint="Opcional. Só preencha se a filial tiver inscrição própria."
      >
        {(props) => (
          <input
            {...props}
            name="document"
            defaultValue={filial?.document ?? ""}
            inputMode="numeric"
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3 font-mono"
          />
        )}
      </Field>

      <EmitenteFiscal filial={filial} campos={estado.campos} />

      {edicao ? (
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={filial.isActive}
            className="size-4 rounded-sm border border-border-control accent-primary"
          />
          {/* Desativar esconde a filial das novas operacoes e PRESERVA o
              historico dela: remocao e ato separado, explicito e confirmado. */}
          <span>Ativa</span>
        </label>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" busy={enviando}>
          {edicao ? "Salvar" : "Criar filial"}
        </Button>
        <Link
          href="/empresa"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 hover:bg-background"
        >
          Voltar
        </Link>
      </div>
    </form>
  );
}
