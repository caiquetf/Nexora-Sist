"use client";

import { useActionState } from "react";
import { Aviso, Badge, Button, Field, Tabela, type Coluna } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import type { DepositoResumo } from "../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

interface Filial {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export function PainelDeDepositos({
  depositos,
  filiais,
  podeGerenciar,
  criar,
}: {
  readonly depositos: readonly DepositoResumo[];
  readonly filiais: readonly Filial[];
  readonly podeGerenciar: boolean;
  readonly criar: Acao;
}) {
  const [estado, acao, criando] = useActionState(criar, ESTADO_INICIAL);
  const nomeDaFilial = new Map(filiais.map((f) => [f.id, `${f.code} — ${f.name}`]));

  const colunas: readonly Coluna<DepositoResumo>[] = [
    {
      key: "code",
      header: "Código",
      celula: (d) => <span className="font-mono text-xs">{d.code}</span>,
    },
    { key: "name", header: "Depósito", celula: (d) => d.name },
    {
      key: "branch",
      header: "Filial",
      celula: (d) => nomeDaFilial.get(d.branchId) ?? "—",
    },
    {
      key: "flags",
      header: "Política",
      celula: (d) => (
        <span className="flex flex-wrap gap-1">
          {d.isDefault ? <Badge tone="info">Padrão</Badge> : null}
          {/* Um deposito que aceita negativo e uma decisao explicita, e precisa
              ficar VISIVEL: quem confere o estoque tem de saber por que aquele
              numero pode estar abaixo de zero. */}
          {d.allowNegative ? <Badge tone="warning">Aceita negativo</Badge> : null}
          {!d.isActive ? <Badge tone="neutral">Inativo</Badge> : null}
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Aviso estado={estado} />

      <Tabela
        titulo="Depósitos da empresa"
        colunas={colunas}
        linhas={depositos}
        chave={(d) => d.id}
        vazio="Nenhum depósito cadastrado ainda."
      />

      {podeGerenciar ? (
        <form
          action={acao}
          className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
        >
          <h2 className="text-lg">Novo depósito</h2>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Filial" required error={estado.campos?.branchId}>
              {(controle) => (
                <select
                  {...controle}
                  name="branchId"
                  required
                  className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                >
                  <option value="">Escolha</option>
                  {filiais.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.code} — {f.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field
              label="Código"
              name="code"
              required
              mono
              hint="Curto e estável: entra no romaneio e na etiqueta."
              error={estado.campos?.code}
            />
          </div>

          <Field label="Nome" name="name" required error={estado.campos?.name} />

          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="isDefault" className="size-4 accent-primary" />
            Depósito padrão desta filial
          </label>

          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="allowNegative" className="mt-3 size-4 accent-primary" />
            <span className="flex flex-col">
              <span className="min-h-11 leading-[2.75rem]">Aceitar saldo negativo</span>
              {/* As duas escolhas sao legitimas, e a tela precisa dizer o que
                  cada uma custa - senao a decisao vira palpite. */}
              <span className="text-xs text-text-muted">
                Ligado, o balcão continua vendendo quando a nota de entrada ainda não chegou.
                Desligado, o estoque nunca fica negativo — e a saída sem saldo é recusada na hora.
              </span>
            </span>
          </label>

          <div>
            <Button type="submit" busy={criando}>
              Criar depósito
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
