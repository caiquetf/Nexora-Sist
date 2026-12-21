"use client";

import { useActionState } from "react";
import { Aviso, Badge, Button, Field, useUltimaResposta } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import { rotuloDePapel } from "../../../../lib/rotulos";
import {
  FORMAS_DO_DESCONTO,
  rotuloDoLimite,
  type LimiteDaPessoa,
  type PoliticaDeDesconto,
} from "./tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

export function PainelDeDescontos({
  politica,
  definirPadrao,
  definirDaPessoa,
  definirPagamento,
}: {
  readonly politica: PoliticaDeDesconto;
  readonly definirPadrao: Acao;
  readonly definirDaPessoa: Acao;
  readonly definirPagamento: Acao;
}) {
  const [estadoPagamento, acaoPagamento, gravandoPagamento] = useActionState(
    definirPagamento,
    ESTADO_INICIAL,
  );
  const [estadoPadrao, acaoPadrao, gravandoPadrao] = useActionState(definirPadrao, ESTADO_INICIAL);
  const [estadoPessoa, acaoPessoa, gravandoPessoa] = useActionState(
    definirDaPessoa,
    ESTADO_INICIAL,
  );
  const ultimo = useUltimaResposta(estadoPadrao, estadoPessoa, estadoPagamento);

  return (
    <div className="flex flex-col gap-6">
      <Aviso estado={ultimo} />

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Limite padrão</h2>
        <p className="text-sm text-text-muted">
          Vale para todos que não têm limite próprio. O dono não tem limite.
        </p>
        <form action={acaoPadrao} className="flex flex-wrap items-end gap-3">
          <Field
            label="Desconto máximo (%)"
            name="defaultLimitPercent"
            inputMode="decimal"
            required
            defaultValue={String(Number(politica.defaultLimitPercent))}
            hint="Use ponto: 7.5"
            error={estadoPadrao.campos?.defaultLimitPercent}
          />
          <Button type="submit" busy={gravandoPadrao}>
            Salvar
          </Button>
        </form>
      </section>

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Desconto de pagamento</h2>
        <p className="text-sm text-text-muted">
          A regra da loja para quem paga numa destas formas, por exemplo 10% no dinheiro ou no Pix.
          O caixa oferece, e o cliente escolhe. Ele conta no limite de quem vende, mas passa inteiro
          mesmo para quem tem limite menor. O teto de cada produto continua valendo. Zero desliga.
        </p>
        <form action={acaoPagamento} className="flex flex-col gap-3">
          <Field
            label="Desconto (%)"
            name="paymentDiscountPercent"
            inputMode="decimal"
            required
            defaultValue={String(Number(politica.paymentDiscountPercent))}
            hint="Use ponto: 7.5"
            error={estadoPagamento.campos?.paymentDiscountPercent}
          />
          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-1 text-sm">Vale para</legend>
            {FORMAS_DO_DESCONTO.map((f) => (
              <label key={f.valor} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="paymentDiscountMethods"
                  value={f.valor}
                  defaultChecked={politica.paymentDiscountMethods.includes(f.valor)}
                />
                {f.rotulo}
              </label>
            ))}
          </fieldset>
          {estadoPagamento.campos?.paymentDiscountMethods ? (
            <p className="text-sm text-danger">{estadoPagamento.campos.paymentDiscountMethods}</p>
          ) : null}
          <div>
            <Button type="submit" busy={gravandoPagamento}>
              Salvar
            </Button>
          </div>
        </form>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg">Por pessoa</h2>
        <ul className="flex flex-col gap-2">
          {politica.pessoas.map((p) => (
            <Pessoa key={p.userId} pessoa={p} acao={acaoPessoa} gravando={gravandoPessoa} />
          ))}
        </ul>
      </section>
    </div>
  );
}

function Pessoa({
  pessoa,
  acao,
  gravando,
}: {
  readonly pessoa: LimiteDaPessoa;
  readonly acao: (dados: FormData) => void;
  readonly gravando: boolean;
}) {
  const dono = pessoa.role === "owner";
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{pessoa.name}</span>
        <span className="text-sm text-text-muted">{rotuloDePapel(pessoa.role)}</span>
        <Badge tone={pessoa.limitPercent === null ? "success" : "neutral"}>
          {rotuloDoLimite(pessoa.limitPercent)}
        </Badge>
        {dono ? null : (
          <span className="text-xs text-text-muted">
            {pessoa.proprio ? "limite próprio" : "segue o padrão da loja"}
          </span>
        )}
      </div>
      {dono ? null : (
        <form action={acao} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="userId" value={pessoa.userId} />
          <Field label={`Limite de ${pessoa.name}`}>
            {(controle) => (
              <select
                {...controle}
                name="modo"
                defaultValue={
                  !pessoa.proprio ? "padrao" : pessoa.limitPercent === null ? "livre" : "proprio"
                }
                className="min-h-11 rounded-md border border-border-control bg-surface px-3"
              >
                <option value="padrao">Padrão da loja</option>
                <option value="proprio">Limite próprio</option>
                <option value="livre">Sem limite</option>
              </select>
            )}
          </Field>
          <Field
            label="Percentual"
            name="limitPercent"
            inputMode="decimal"
            defaultValue={
              pessoa.proprio && pessoa.limitPercent !== null
                ? String(Number(pessoa.limitPercent))
                : ""
            }
            hint="Só para limite próprio."
          />
          <Button type="submit" variant="secondary" busy={gravando}>
            Salvar
          </Button>
        </form>
      )}
    </li>
  );
}
