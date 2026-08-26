"use client";

import { useActionState } from "react";
import { Aviso, Button, Field } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

interface Opcao {
  readonly id: string;
  readonly rotulo: string;
}

export function FormularioDeTerminal({
  acao,
  filiais,
  depositos,
}: {
  readonly acao: Acao;
  readonly filiais: readonly Opcao[];
  readonly depositos: readonly Opcao[];
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  return (
    <form
      action={enviar}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <Aviso estado={estado} />
      <div>
        <h2 className="text-lg">Cadastrar terminal</h2>
        <p className="text-sm text-text-muted">
          O depósito é de onde a mercadoria do balcão sai. Sem ele o terminal cadastra, mas não
          vende: ninguém escolhe depósito com o cliente na frente.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Filial" required error={estado.campos?.branchId}>
          {(controle) => (
            <select
              {...controle}
              name="branchId"
              required
              defaultValue={filiais[0]?.id ?? ""}
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            >
              {filiais.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.rotulo}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Código" name="code" required mono error={estado.campos?.code} />
        <Field label="Nome" name="name" required error={estado.campos?.name} />
        <Field label="Depósito" error={estado.campos?.warehouseId}>
          {(controle) => (
            <select
              {...controle}
              name="warehouseId"
              defaultValue={depositos[0]?.id ?? ""}
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            >
              <option value="">Sem depósito</option>
              {depositos.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.rotulo}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <div>
        <Button type="submit" busy={enviando}>
          Cadastrar
        </Button>
      </div>
    </form>
  );
}

/**
 * O consumidor padrão do balcão.
 *
 * Sem ele, todo cupom exige o cliente — e no balcão quase ninguém se
 * identifica. Exigir a escolha em cada venda faria o operador criar
 * "Consumidor 2", "consumidor final", "CF" ao longo dos meses, e limpar isso
 * depois é trabalho de gente.
 */
export function FormularioDeConsumidor({
  acao,
  atual,
  tolerancia,
  clientes,
}: {
  readonly acao: Acao;
  readonly atual: string | null;
  readonly tolerancia: string;
  readonly clientes: readonly Opcao[];
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  return (
    <form
      action={enviar}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <Aviso estado={estado} />
      <div>
        <h2 className="text-lg">Preferências do balcão</h2>
        <p className="text-sm text-text-muted">
          O <strong>consumidor padrão</strong> é o cliente usado quando a venda de balcão não
          identifica ninguém. Em branco, cada cupom passa a exigir o cliente.
        </p>
      </div>
      <Field label="Cliente" error={estado.campos?.defaultCustomerId}>
        {(controle) => (
          <select
            {...controle}
            name="defaultCustomerId"
            defaultValue={atual ?? ""}
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          >
            <option value="">Nenhum — exigir o cliente em cada venda</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.rotulo}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field
        label="Tolerância de diferença no fechamento"
        name="differenceTolerance"
        inputMode="decimal"
        defaultValue={tolerancia}
        hint="Acima disso, fechar o caixa exige justificativa. Zero: qualquer diferença exige."
        error={estado.campos?.differenceTolerance}
      />
      <div>
        <Button type="submit" variant="secondary" busy={enviando}>
          Salvar
        </Button>
      </div>
    </form>
  );
}

/**
 * Corrigir um terminal já cadastrado.
 *
 * Existe porque o cadastro aceita terminal SEM depósito — e um terminal sem
 * depósito não vende. Sem este formulário, o conserto de um clique errado só
 * existiria no banco.
 */
export function FormularioDeEdicao({
  acao,
  terminal,
  depositos,
}: {
  readonly acao: Acao;
  readonly terminal: {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly warehouseId: string | null;
    readonly isActive: boolean;
  };
  readonly depositos: readonly Opcao[];
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  // O depósito JÁ CONFIGURADO entra na lista mesmo que não esteja entre os
  // ativos: um `<select>` cujo `defaultValue` não casa com opção nenhuma
  // aparece vazio, e salvar removeria o depósito sem ninguém pedir
  // (CLAUDE.md, defeito 3).
  const opcoes =
    terminal.warehouseId && !depositos.some((d) => d.id === terminal.warehouseId)
      ? [{ id: terminal.warehouseId, rotulo: "(depósito desativado ou removido)" }, ...depositos]
      : depositos;

  return (
    <form
      action={enviar}
      className="flex flex-wrap items-end gap-3 border-t border-border p-3"
      aria-label={`Editar terminal ${terminal.code}`}
    >
      <input type="hidden" name="terminalId" value={terminal.id} />
      <Aviso estado={estado} />
      <Field
        label="Nome"
        name="name"
        required
        defaultValue={terminal.name}
        error={estado.campos?.name}
      />
      <Field label="Depósito" error={estado.campos?.warehouseId}>
        {(controle) => (
          <select
            {...controle}
            name="warehouseId"
            defaultValue={terminal.warehouseId ?? ""}
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          >
            <option value="">Sem depósito</option>
            {opcoes.map((d) => (
              <option key={d.id} value={d.id}>
                {d.rotulo}
              </option>
            ))}
          </select>
        )}
      </Field>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="isActive" defaultChecked={terminal.isActive} />
        <span>Ativo</span>
      </label>
      <Button type="submit" variant="secondary" size="sm" busy={enviando}>
        Salvar
      </Button>
    </form>
  );
}
