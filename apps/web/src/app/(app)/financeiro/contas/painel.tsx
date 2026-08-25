"use client";

import { useActionState } from "react";
import { Aviso, Badge, Button, Field } from "../../../../ui";
import { ESTADO_INICIAL } from "../../../../lib/formulario";
import { criarConta, definirContasPadrao } from "../acoes";
import { ROTULO_DA_NATUREZA, type ContaContabil } from "../tipos";

export interface ContasPadrao {
  readonly clientes: string | null;
  readonly fornecedores: string | null;
  readonly receitaDeVendas: string | null;
  readonly caixa: string | null;
}

export function PainelDeContas({
  contas,
  padrao,
  podeGerenciar,
}: {
  readonly contas: readonly ContaContabil[];
  readonly padrao: ContasPadrao;
  readonly podeGerenciar: boolean;
}) {
  const [criacao, acaoDeCriar, criando] = useActionState(criarConta, ESTADO_INICIAL);
  const [preferencias, acaoDePreferencias, salvando] = useActionState(
    definirContasPadrao,
    ESTADO_INICIAL,
  );

  const analiticas = contas.filter((c) => c.isPostable && c.isActive);
  const porNatureza = (kind: string) => analiticas.filter((c) => c.kind === kind);
  const faltaConfigurar = !padrao.clientes || !padrao.receitaDeVendas;

  return (
    <div className="flex flex-col gap-6">
      <Aviso estado={criacao} />
      <Aviso estado={preferencias} />

      {podeGerenciar ? (
        <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">Contas padrão</h2>
          {/* Diz o que MUDA ao configurar, e não apenas que há campos vazios:
              sem isso, ninguém sabe por que a venda não gerou título. */}
          <p className="text-sm text-text-muted">
            Decidem quais contas a emissão automática usa. Enquanto não estiverem preenchidas, uma
            venda concluída acontece normalmente e <strong>não gera título a receber</strong>.
          </p>
          {faltaConfigurar ? (
            <p
              role="status"
              className="rounded-md border border-warning bg-warning p-3 text-sm text-warning-foreground"
            >
              Faltam as contas de clientes e de receita de vendas. Enquanto isso, o diagnóstico do
              Financeiro vai apontar as vendas concluídas sem título.
            </p>
          ) : null}

          <form action={acaoDePreferencias} className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Escolha
                nome="clientes"
                rotulo="Clientes"
                opcoes={porNatureza("asset")}
                atual={padrao.clientes}
              />
              <Escolha
                nome="receitaDeVendas"
                rotulo="Receita de vendas"
                opcoes={porNatureza("revenue")}
                atual={padrao.receitaDeVendas}
              />
              <Escolha
                nome="fornecedores"
                rotulo="Fornecedores"
                opcoes={porNatureza("liability")}
                atual={padrao.fornecedores}
              />
              <Escolha
                nome="caixa"
                rotulo="Caixa"
                opcoes={porNatureza("asset")}
                atual={padrao.caixa}
              />
            </div>
            <div>
              <Button type="submit" busy={salvando}>
                Salvar contas padrão
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      {podeGerenciar ? (
        <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">Nova conta</h2>
          <p className="text-sm text-text-muted">
            Uma conta com filhas vira sintética e deixa de receber lançamento — lançar na mãe e na
            filha somaria o valor duas vezes no balancete.
          </p>
          <form action={acaoDeCriar} className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Código" name="code" required mono error={criacao.campos?.code} />
              <Field label="Nome" name="name" required error={criacao.campos?.name} />
              <Field label="Natureza" required error={criacao.campos?.kind}>
                {(controle) => (
                  <select
                    {...controle}
                    name="kind"
                    required
                    className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                  >
                    {Object.entries(ROTULO_DA_NATUREZA).map(([valor, rotulo]) => (
                      <option key={valor} value={valor}>
                        {rotulo}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                label="Dentro de"
                hint="A filha herda a natureza da mãe."
                error={criacao.campos?.parentId}
              >
                {(controle) => (
                  <select
                    {...controle}
                    name="parentId"
                    className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                  >
                    <option value="">Primeiro nível</option>
                    {contas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <div>
              <Button type="submit" busy={criando}>
                Criar conta
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg">Plano de contas</h2>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[30rem] border-collapse text-sm">
            <caption className="sr-only">Contas contábeis da empresa</caption>
            <thead>
              <tr className="border-b border-border bg-surface text-left">
                <th scope="col" className="p-3">
                  Conta
                </th>
                <th scope="col" className="p-3">
                  Natureza
                </th>
                <th scope="col" className="p-3">
                  Recebe lançamento
                </th>
              </tr>
            </thead>
            <tbody>
              {contas.length === 0 ? (
                <tr>
                  <td colSpan={3} className="p-4 text-center text-text-muted">
                    Nenhuma conta ainda. Crie o plano antes de lançar.
                  </td>
                </tr>
              ) : (
                contas.map((c) => (
                  <tr key={c.id} className="border-b border-border last:border-0">
                    <td className="p-3">
                      {/* A indentação mostra a árvore sem exigir que a pessoa
                          decore os códigos. */}
                      <span style={{ paddingLeft: `${c.nivel * 1.25}rem` }}>
                        <span className="font-mono text-xs text-text-muted">{c.code}</span> {c.name}
                      </span>
                    </td>
                    <td className="p-3">{ROTULO_DA_NATUREZA[c.kind] ?? c.kind}</td>
                    <td className="p-3">
                      {c.isPostable ? (
                        <Badge tone="success">Analítica</Badge>
                      ) : (
                        <Badge tone="neutral">Sintética</Badge>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Escolha({
  nome,
  rotulo,
  opcoes,
  atual,
}: {
  readonly nome: string;
  readonly rotulo: string;
  readonly opcoes: readonly ContaContabil[];
  readonly atual: string | null;
}) {
  return (
    <Field label={rotulo}>
      {(controle) => (
        <select
          {...controle}
          name={nome}
          defaultValue={atual ?? ""}
          className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
        >
          <option value="">Não definida</option>
          {opcoes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} — {c.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
