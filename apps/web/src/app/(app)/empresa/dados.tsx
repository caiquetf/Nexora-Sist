"use client";

import { useActionState } from "react";
import type { CompanySummary } from "@nexora/contracts";
import { REGIMES_TRIBUTARIOS, ROTULO_DO_REGIME } from "@nexora/contracts";
import { Aviso, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";
import { documento } from "../../../lib/rotulos";

/**
 * Dados cadastrais da empresa.
 *
 * O CNPJ aparece, mas nao se edita. Ele identifica a pessoa juridica perante o
 * fisco: trocar o documento de uma empresa que ja emitiu documento nao e
 * correcao de cadastro, e outra empresa - e a nota emitida ontem passaria a
 * apontar para alguem que nao a emitiu. Quem precisa disso cria outra empresa.
 */
export function DadosDaEmpresa({
  empresa,
  acao,
  somenteLeitura,
}: {
  readonly empresa: CompanySummary;
  readonly acao: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
  readonly somenteLeitura: boolean;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  if (somenteLeitura) {
    return (
      <dl className="grid gap-3 sm:grid-cols-2">
        <Linha rotulo="Razão social" valor={empresa.legalName} />
        <Linha rotulo="Nome fantasia" valor={empresa.tradeName ?? "—"} />
        <Linha rotulo="CNPJ / CPF" valor={documento(empresa.document)} mono />
        <Linha rotulo="Moeda base" valor={empresa.baseCurrency} mono />
        <Linha
          rotulo="Regime tributário"
          valor={empresa.taxRegime ? ROTULO_DO_REGIME[empresa.taxRegime] : "Não declarado"}
        />
      </dl>
    );
  }

  return (
    <form action={enviar} className="flex max-w-2xl flex-col gap-4">
      <Aviso estado={estado} />

      <Field label="Razão social" error={estado.campos?.legalName} required>
        {(props) => (
          <input
            {...props}
            name="legalName"
            defaultValue={empresa.legalName}
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          />
        )}
      </Field>

      <Field label="Nome fantasia" error={estado.campos?.tradeName}>
        {(props) => (
          <input
            {...props}
            name="tradeName"
            defaultValue={empresa.tradeName ?? ""}
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          />
        )}
      </Field>

      <Field
        label="CNPJ / CPF"
        hint="O documento identifica a empresa perante o fisco e não muda aqui."
      >
        {(props) => (
          <input
            {...props}
            defaultValue={documento(empresa.document)}
            disabled
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3 font-mono disabled:opacity-60"
          />
        )}
      </Field>

      <Field
        label="Moeda base"
        error={estado.campos?.baseCurrency}
        hint="Código ISO 4217, como BRL. Define a escala de arredondamento dos valores."
        required
      >
        {(props) => (
          <input
            {...props}
            name="baseCurrency"
            defaultValue={empresa.baseCurrency}
            maxLength={3}
            className="min-h-11 w-24 rounded-md border border-border-control bg-surface px-3 font-mono uppercase"
          />
        )}
      </Field>

      {/* O regime decide a tributacao inteira: no Simples a mercadoria sai com
          CSOSN e sem ICMS destacado, fora dele com CST e ICMS destacado. Fica
          em branco enquanto nao for declarado - um padrao escolhido por nos
          seria um palpite sobre o regime do cliente, e o palpite sai numa nota
          que a SEFAZ autoriza e o fisco glosa depois. */}
      <Field
        label="Regime tributário"
        error={estado.campos?.taxRegime}
        hint="Exigido para emitir nota fiscal. Confira no cartão do CNPJ antes de escolher."
      >
        {(props) => (
          <select
            {...props}
            name="taxRegime"
            defaultValue={empresa.taxRegime ?? ""}
            className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
          >
            <option value="">Não declarado</option>
            {REGIMES_TRIBUTARIOS.map((crt) => (
              <option key={crt} value={crt}>
                {ROTULO_DO_REGIME[crt]}
              </option>
            ))}
          </select>
        )}
      </Field>

      <div>
        <Button type="submit" busy={enviando}>
          Salvar
        </Button>
      </div>
    </form>
  );
}

function Linha({
  rotulo,
  valor,
  mono = false,
}: {
  readonly rotulo: string;
  readonly valor: string;
  readonly mono?: boolean;
}) {
  return (
    <div>
      <dt className="text-sm text-text-muted">{rotulo}</dt>
      <dd className={mono ? "font-mono" : undefined}>{valor}</dd>
    </div>
  );
}
