"use client";

import { useActionState } from "react";
import { Aviso, Button, Field } from "../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../lib/formulario";

/**
 * Instalacao inicial.
 *
 * Um formulario so, e nao um assistente de varios passos. Sao nove campos: um
 * assistente acrescentaria tres telas e a chance de perder o preenchido ao
 * voltar, para resolver um problema que nao existe nesta escala.
 *
 * A senha aparece com o minimo explicado ANTES de ser digitada. Esta e a unica
 * conta da instalacao no momento em que e criada: descobrir a regra depois de
 * o formulario ser recusado, com os outros oito campos ja preenchidos, e o
 * comeco errado.
 */
export function FormularioDeInstalacao({
  acao,
}: {
  readonly acao: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  return (
    <form action={enviar} className="flex flex-col gap-6">
      <Aviso estado={estado} />

      <fieldset className="flex flex-col gap-4">
        <legend className="text-lg font-semibold">A empresa</legend>

        <Field label="Razao social" error={estado.campos?.legalName} required>
          {(props) => (
            <input
              {...props}
              name="legalName"
              autoComplete="organization"
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            />
          )}
        </Field>

        <Field label="Nome fantasia" error={estado.campos?.tradeName}>
          {(props) => (
            <input
              {...props}
              name="tradeName"
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            />
          )}
        </Field>

        <Field
          label="CNPJ ou CPF"
          error={estado.campos?.document}
          hint="Pode digitar com pontuacao. Nao muda depois: e ele que identifica a empresa perante o fisco."
          required
        >
          {(props) => (
            <input
              {...props}
              name="document"
              inputMode="numeric"
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3 font-mono"
            />
          )}
        </Field>

        <Field
          label="Moeda base"
          error={estado.campos?.baseCurrency}
          hint="Codigo ISO 4217. Define a escala de arredondamento dos valores."
        >
          {(props) => (
            <input
              {...props}
              name="baseCurrency"
              defaultValue="BRL"
              maxLength={3}
              className="min-h-11 w-24 rounded-md border border-border-control bg-surface px-3 font-mono uppercase"
            />
          )}
        </Field>

        <Field
          label="Primeira filial"
          error={estado.campos?.branchName}
          hint="A operacao acontece sempre numa filial, nunca na empresa."
        >
          {(props) => (
            <input
              {...props}
              name="branchName"
              defaultValue="Matriz"
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            />
          )}
        </Field>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="text-lg font-semibold">O proprietario</legend>
        <p className="text-sm text-text-muted">
          A primeira conta da instalacao. E a unica que pode alterar a matriz de permissoes.
        </p>

        <Field label="Nome" error={estado.campos?.name} required>
          {(props) => (
            <input
              {...props}
              name="name"
              autoComplete="name"
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            />
          )}
        </Field>

        <Field label="E-mail" error={estado.campos?.email} required>
          {(props) => (
            <input
              {...props}
              type="email"
              name="email"
              autoComplete="username"
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            />
          )}
        </Field>

        <Field
          label="Senha"
          error={estado.campos?.password}
          hint="Pelo menos 12 caracteres. Uma frase longa protege mais do que uma senha curta com simbolos - e e mais facil de lembrar."
          required
        >
          {(props) => (
            <input
              {...props}
              type="password"
              name="password"
              autoComplete="new-password"
              minLength={12}
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            />
          )}
        </Field>
      </fieldset>

      <div>
        <Button type="submit" busy={enviando}>
          Concluir instalacao
        </Button>
      </div>
    </form>
  );
}
