"use client";

import { dataLocal } from "@nexora/contracts";
import Link from "next/link";
import { useActionState, useState } from "react";
import { Aviso, Button, Field } from "../../../../../ui";
import { ESTADO_INICIAL } from "../../../../../lib/formulario";
import { emitirTitulo } from "../../acoes";
import { ROTULO_DA_NATUREZA, type ContaContabil } from "../../tipos";

interface Opcao {
  readonly id: string;
  readonly rotulo: string;
}

/**
 * Emissão de título.
 *
 * Duas contas, e a distinção é a parte que confunde: a **conta do título** é
 * onde a dívida mora (Clientes, Fornecedores), e a **contrapartida** é de onde
 * o valor veio (Receita, Despesa). Os rótulos dizem isso com palavras, e não
 * com jargão — "quem deve" e "o que originou".
 */
export function FormularioDeTitulo({
  contas,
  parceiros,
  filiais,
  centros,
}: {
  readonly contas: readonly ContaContabil[];
  readonly parceiros: readonly Opcao[];
  readonly filiais: readonly Opcao[];
  readonly centros: readonly Opcao[];
}) {
  const [estado, enviar, enviando] = useActionState(emitirTitulo, ESTADO_INICIAL);
  const [especie, definirEspecie] = useState("receivable");
  const hoje = dataLocal();

  const analiticas = contas.filter((c) => c.isPostable && c.isActive);
  // A receber mora no ATIVO; a pagar, no PASSIVO. Filtrar aqui evita o erro que
  // só apareceria no balancete, semanas depois.
  const doTitulo = analiticas.filter((c) =>
    especie === "receivable" ? c.kind === "asset" : c.kind === "liability",
  );
  const contrapartidas = analiticas.filter((c) =>
    especie === "receivable" ? c.kind === "revenue" : c.kind === "expense",
  );
  const faltamContas = doTitulo.length === 0 || contrapartidas.length === 0;

  return (
    <form action={enviar} className="flex flex-col gap-6">
      <Aviso estado={estado} />

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Documento</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Espécie" required error={estado.campos?.kind}>
            {(controle) => (
              <select
                {...controle}
                name="kind"
                value={especie}
                onChange={(e) => definirEspecie(e.target.value)}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="receivable">A receber</option>
                <option value="payable">A pagar</option>
              </select>
            )}
          </Field>

          {/* Sem `required`: o parceiro pode vir pelo documento, logo abaixo.
              Com ele, o navegador barraria o envio antes de a acao ter a chance
              de resolver o documento. */}
          <Field
            label={especie === "receivable" ? "Quem deve" : "A quem devo"}
            error={estado.campos?.partnerId}
          >
            {(controle) => (
              <select
                {...controle}
                name="partnerId"
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Escolha</option>
                {parceiros.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.rotulo}
                  </option>
                ))}
              </select>
            )}
          </Field>

          {/* A lista traz os primeiros duzentos; num cadastro maior, o
              duzentos-e-um so e alcancavel por aqui. */}
          <Field
            label="Ou o CPF/CNPJ do parceiro"
            name="partnerDocument"
            hint="Use quando ele não estiver na lista acima."
            error={estado.campos?.partnerDocument}
          />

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

          <Field
            label="Valor"
            name="amount"
            inputMode="decimal"
            required
            error={estado.campos?.amount}
          />

          <Field
            label="Emissão"
            name="issueDate"
            type="date"
            required
            defaultValue={hoje}
            error={estado.campos?.issueDate}
          />
          <Field
            label="Vencimento"
            name="dueDate"
            type="date"
            required
            defaultValue={hoje}
            error={estado.campos?.dueDate}
          />
        </div>
        <Field label="Descrição" name="description" error={estado.campos?.description} />
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Contabilização</h2>
        <p className="text-sm text-text-muted">
          Toda emissão gera o lançamento no razão. A conta do título é onde a dívida fica; a
          contrapartida é o que originou o valor.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={especie === "receivable" ? "Conta de clientes" : "Conta de fornecedores"}
            required
            hint="Onde a dívida fica registrada."
            error={estado.campos?.accountId}
          >
            {(controle) => (
              <select
                {...controle}
                name="accountId"
                required
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Escolha</option>
                {doTitulo.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            )}
          </Field>

          <Field
            label={especie === "receivable" ? "Conta de receita" : "Conta de despesa"}
            required
            hint="O que originou o valor."
            error={estado.campos?.counterAccountId}
          >
            {(controle) => (
              <select
                {...controle}
                name="counterAccountId"
                required
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Escolha</option>
                {contrapartidas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            )}
          </Field>

          {centros.length > 0 ? (
            <Field label="Centro de custo" error={estado.campos?.costCenterId}>
              {(controle) => (
                <select
                  {...controle}
                  name="costCenterId"
                  className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                >
                  <option value="">Nenhum</option>
                  {centros.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.rotulo}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ) : null}
        </div>

        {faltamContas ? (
          <p
            role="status"
            className="rounded-md border border-warning bg-warning p-3 text-sm text-warning-foreground"
          >
            Faltam contas analíticas de{" "}
            {ROTULO_DA_NATUREZA[especie === "receivable" ? "asset" : "liability"]} e de{" "}
            {ROTULO_DA_NATUREZA[especie === "receivable" ? "revenue" : "expense"]} no plano de
            contas. Crie-as antes de emitir o título.
          </p>
        ) : null}
      </section>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" busy={enviando} disabled={faltamContas}>
          Emitir título
        </Button>
        <Link href="/financeiro/titulos" className="min-h-11 self-center text-sm hover:underline">
          Voltar
        </Link>
      </div>
    </form>
  );
}
