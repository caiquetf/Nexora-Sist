"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ROLE_VALUES, type BranchSummary, type UserSummary } from "@nexora/contracts";
import { Button, Field } from "../../../ui";
import { ROTULO_DE_PAPEL } from "../../../lib/rotulos";
import { ESTADO_INICIAL, TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Cadastro e edicao de usuario.
 *
 * Tela propria, e nao janela sobreposta: o endereco fica linkavel ("abre o
 * cadastro do Joao"), o botao voltar funciona, e em 360px nao ha o problema de
 * uma janela mais alta do que a tela com o botao de salvar fora do alcance.
 *
 * O e-mail nao e editavel na edicao de proposito - ele identifica a pessoa na
 * INSTALACAO inteira, e troca-lo aqui mudaria silenciosamente o login dela em
 * todas as empresas em que ela trabalha.
 */
export function FormularioDeUsuario({
  acao,
  usuario,
  filiais,
}: {
  readonly acao: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
  readonly usuario?: UserSummary;
  readonly filiais: readonly BranchSummary[];
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);
  const edicao = usuario !== undefined;

  return (
    <form action={enviar} className="flex max-w-2xl flex-col gap-4">
      {usuario ? <input type="hidden" name="userId" value={usuario.id} /> : null}

      {/* Resumo do erro antes dos campos: quem usa leitor de tela encontra o
          problema sem varrer o formulario inteiro atras do campo vermelho. */}
      {estado.mensagem ? (
        <p
          role={estado.ok ? "status" : "alert"}
          className={
            estado.ok
              ? "rounded-md border border-success bg-surface p-3 text-sm"
              : "rounded-md border border-danger bg-surface p-3 text-sm"
          }
        >
          {estado.mensagem}
          {!estado.ok && estado.traceId && estado.traceId !== TRACE_LOCAL ? (
            <span className="block text-xs text-text-muted">Referencia: {estado.traceId}</span>
          ) : null}
        </p>
      ) : null}

      <Field label="Nome" error={estado.campos?.name} required>
        {(props) => (
          <input
            {...props}
            name="name"
            defaultValue={usuario?.name ?? ""}
            autoComplete="name"
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          />
        )}
      </Field>

      <Field
        label="E-mail"
        error={estado.campos?.email}
        hint={edicao ? "O e-mail identifica a pessoa na instalacao e nao muda aqui." : undefined}
        required={!edicao}
      >
        {(props) => (
          <input
            {...props}
            type="email"
            name="email"
            defaultValue={usuario?.email ?? ""}
            autoComplete="email"
            disabled={edicao}
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3 disabled:opacity-60"
          />
        )}
      </Field>

      {edicao ? null : (
        <Field
          label="Senha"
          error={estado.campos?.password}
          hint="Pelo menos 12 caracteres. Uma frase longa protege mais do que uma senha curta com simbolos."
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
      )}

      <Field label="Papel" error={estado.campos?.role}>
        {(props) => (
          <select
            {...props}
            name="role"
            defaultValue={usuario?.role ?? "operator"}
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          >
            {ROLE_VALUES.map((papel) => (
              <option key={papel} value={papel}>
                {ROTULO_DE_PAPEL[papel]}
              </option>
            ))}
          </select>
        )}
      </Field>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-medium">Filiais</legend>
        {/* Nenhuma marcada = todas. E o padrao certo para a maioria das
            instalacoes, onde a separacao por filial e excecao e nao regra. */}
        <p className="text-sm text-text-muted">
          Sem nenhuma marcada, a pessoa alcanca todas as filiais da empresa.
        </p>
        {filiais.length === 0 ? (
          <p className="text-sm text-text-muted">Esta empresa ainda nao tem filiais cadastradas.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {filiais.map((filial) => (
              <label key={filial.id} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  name="branchIds"
                  value={filial.id}
                  defaultChecked={usuario?.branchIds.includes(filial.id) ?? false}
                  className="size-4 rounded-sm border border-border-control accent-primary"
                />
                <span>
                  {filial.code} · {filial.name}
                </span>
              </label>
            ))}
          </div>
        )}
      </fieldset>

      {edicao ? (
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={usuario.isActive}
            className="size-4 rounded-sm border border-border-control accent-primary"
          />
          <span>Ativo nesta empresa</span>
        </label>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" busy={enviando}>
          {edicao ? "Salvar" : "Criar usuario"}
        </Button>
        <Link
          href="/usuarios"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 hover:bg-background"
        >
          Voltar
        </Link>
      </div>
    </form>
  );
}
