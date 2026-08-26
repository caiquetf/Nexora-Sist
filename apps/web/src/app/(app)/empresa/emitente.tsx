"use client";

import type { BranchSummary } from "@nexora/contracts";
import { UNIDADES_DA_FEDERACAO } from "@nexora/contracts";
import { Field } from "../../../ui";

/**
 * Os dados do emitente, no cadastro da FILIAL.
 *
 * Quem emite a nota e o estabelecimento, e o municipio dele determina o ISS, a
 * aliquota interna do ICMS e o DIFAL da operacao interestadual - por isso o
 * endereco fica aqui, e nao na empresa.
 *
 * Nenhum campo e obrigatorio na tela, e isso e deliberado: quem ainda nao emite
 * nota cadastra filial sem endereco. Quem exige o preenchimento e a EMISSAO,
 * que recusa dizendo qual campo falta - um `required` aqui bloquearia o
 * cadastro de quem nem chegou a contratar o modulo fiscal.
 */
export function EmitenteFiscal({
  filial,
  campos,
}: {
  readonly filial?: BranchSummary;
  readonly campos: Readonly<Record<string, string>> | undefined;
}) {
  return (
    <fieldset className="flex flex-col gap-4 rounded-md border border-border-control p-4">
      <legend className="px-1 text-sm text-text-muted">Emitente fiscal</legend>

      <p className="text-sm text-text-muted">
        Só é exigido na emissão de nota. Enquanto estiver em branco, a filial opera normalmente.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Inscrição estadual"
          error={campos?.stateRegistration}
          hint="ISENTO é um valor válido."
        >
          {(props) => (
            <Texto {...props} name="stateRegistration" valor={filial?.stateRegistration} mono />
          )}
        </Field>

        <Field label="Inscrição municipal" error={campos?.municipalRegistration}>
          {(props) => (
            <Texto
              {...props}
              name="municipalRegistration"
              valor={filial?.municipalRegistration}
              mono
            />
          )}
        </Field>

        <Field
          label="IE de substituto tributário"
          error={campos?.stRegistration}
          hint="Só quando a filial for substituta na UF de destino."
        >
          {(props) => (
            <Texto {...props} name="stRegistration" valor={filial?.stRegistration} mono />
          )}
        </Field>

        <Field label="CNAE principal" error={campos?.cnae} hint="Sete dígitos.">
          {(props) => <Texto {...props} name="cnae" valor={filial?.cnae} mono />}
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="CEP" error={campos?.zipCode} hint="Oito dígitos.">
          {(props) => <Texto {...props} name="zipCode" valor={filial?.zipCode} mono />}
        </Field>

        <div className="sm:col-span-2">
          <Field label="Logradouro" error={campos?.street}>
            {(props) => <Texto {...props} name="street" valor={filial?.street} />}
          </Field>
        </div>

        <Field label="Número" error={campos?.number}>
          {(props) => <Texto {...props} name="number" valor={filial?.number} />}
        </Field>

        <Field label="Complemento" error={campos?.complement}>
          {(props) => <Texto {...props} name="complement" valor={filial?.complement} />}
        </Field>

        <Field label="Bairro" error={campos?.district}>
          {(props) => <Texto {...props} name="district" valor={filial?.district} />}
        </Field>

        <Field label="Cidade" error={campos?.city}>
          {(props) => <Texto {...props} name="city" valor={filial?.city} />}
        </Field>

        <Field
          label="Município no IBGE"
          error={campos?.cityCode}
          hint="Código IBGE, sete dígitos. É ele que vai no XML, e não o nome."
        >
          {(props) => <Texto {...props} name="cityCode" valor={filial?.cityCode} mono />}
        </Field>

        <Field label="UF" error={campos?.state}>
          {(props) => (
            <select
              {...props}
              name="state"
              defaultValue={filial?.state ?? ""}
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            >
              <option value="">—</option>
              {UNIDADES_DA_FEDERACAO.map((uf) => (
                <option key={uf} value={uf}>
                  {uf}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field label="Telefone" error={campos?.phone}>
          {(props) => <Texto {...props} name="phone" valor={filial?.phone} />}
        </Field>
      </div>
    </fieldset>
  );
}

function Texto({
  name,
  valor,
  mono = false,
  ...props
}: {
  readonly name: string;
  readonly valor: string | null | undefined;
  readonly mono?: boolean;
} & Record<string, unknown>) {
  return (
    <input
      {...props}
      name={name}
      defaultValue={valor ?? ""}
      className={`min-h-11 w-full rounded-md border border-border-control bg-surface px-3${
        mono ? " font-mono" : ""
      }`}
    />
  );
}
