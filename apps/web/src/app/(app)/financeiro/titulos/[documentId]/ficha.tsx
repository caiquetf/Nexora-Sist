"use client";

import { dataLocal } from "@nexora/contracts";
import { useActionState } from "react";
import {
  Aviso,
  Badge,
  Button,
  Field,
  Tabela,
  type BadgeTone,
  type Coluna,
} from "../../../../../ui";
import { ESTADO_INICIAL } from "../../../../../lib/formulario";
import { baixarTitulo, cancelarTitulo, estornarBaixa } from "../../acoes";
import {
  ROTULO_DA_ESPECIE,
  ROTULO_DA_SITUACAO,
  data,
  dinheiro,
  type BaixaRegistrada,
  type ContaBancaria,
  type ContaContabil,
  type TituloDetalhe,
} from "../../tipos";

const TOM: Readonly<Record<string, BadgeTone>> = Object.freeze({
  open: "info",
  partial: "warning",
  settled: "success",
  cancelled: "neutral",
});

export function FichaDoTitulo({
  titulo,
  moeda,
  contas,
  bancos,
  podeBaixar,
  podeEstornar,
}: {
  readonly titulo: TituloDetalhe;
  readonly moeda: string;
  readonly contas: readonly ContaContabil[];
  readonly bancos: readonly ContaBancaria[];
  readonly podeBaixar: boolean;
  readonly podeEstornar: boolean;
}) {
  const [baixa, acaoDeBaixa, baixando] = useActionState(baixarTitulo, ESTADO_INICIAL);
  const [estorno, acaoDeEstorno, estornando] = useActionState(estornarBaixa, ESTADO_INICIAL);
  const [cancelamento, acaoDeCancelar, cancelando] = useActionState(cancelarTitulo, ESTADO_INICIAL);

  const emAberto = Number.parseFloat(titulo.openAmount) > 0;
  const aberto = titulo.status === "open" || titulo.status === "partial";
  const analiticas = contas.filter((c) => c.isPostable && c.isActive);

  const colunas: readonly Coluna<BaixaRegistrada>[] = [
    { key: "data", header: "Data", celula: (b) => data(b.settlementDate) },
    {
      key: "tipo",
      header: "O que é",
      celula: (b) =>
        b.kind === "reversal" ? (
          <Badge tone="warning">Estorno</Badge>
        ) : (
          <Badge tone="success">Baixa</Badge>
        ),
    },
    {
      key: "amount",
      header: "Principal",
      numerico: true,
      celula: (b) => dinheiro(b.amount, moeda),
    },
    {
      key: "discount",
      header: "Desconto",
      numerico: true,
      celula: (b) => (Number.parseFloat(b.discount) > 0 ? dinheiro(b.discount, moeda) : "—"),
    },
    {
      key: "interest",
      header: "Juros",
      numerico: true,
      celula: (b) => (Number.parseFloat(b.interest) > 0 ? dinheiro(b.interest, moeda) : "—"),
    },
    {
      key: "acao",
      header: "",
      celula: (b) =>
        podeEstornar && b.kind === "settlement" && !temEstorno(titulo.baixas, b.id) ? (
          <form action={acaoDeEstorno} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="documentId" value={titulo.id} />
            <input type="hidden" name="settlementId" value={b.id} />
            <Field label="Motivo" name="reason" className="min-w-0 grow" />
            <Button type="submit" variant="ghost" size="sm" busy={estornando}>
              Estornar
            </Button>
          </form>
        ) : (
          "—"
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Aviso estado={baixa} />
      <Aviso estado={estorno} />
      <Aviso estado={cancelamento} />

      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={TOM[titulo.status] ?? "neutral"}>
          {ROTULO_DA_SITUACAO[titulo.status] ?? titulo.status}
        </Badge>
        <span className="font-mono text-xs text-text-muted">{titulo.number}</span>
        <span className="text-sm text-text-muted">
          {ROTULO_DA_ESPECIE[titulo.kind] ?? titulo.kind}
        </span>
        {titulo.origin === "sale" ? (
          <span className="text-sm text-text-muted">Gerado por uma venda</span>
        ) : null}
      </div>

      <section className="grid gap-2 rounded-lg border border-border bg-surface p-4 text-sm sm:grid-cols-2">
        <Valor rotulo="Emissão" valor={data(titulo.issueDate)} />
        <Valor rotulo="Vencimento" valor={data(titulo.dueDate)} />
        <Valor rotulo="Valor" valor={dinheiro(titulo.amount, moeda)} />
        <Valor rotulo="Baixado" valor={dinheiro(titulo.settledAmount, moeda)} />
        <div className="flex justify-between border-t border-border pt-2 text-base font-semibold sm:col-span-2">
          <span>Em aberto</span>
          <span className="nx-numeric">{dinheiro(titulo.openAmount, moeda)}</span>
        </div>
        {titulo.cancelReason ? (
          <p className="text-text-muted sm:col-span-2">Cancelado: {titulo.cancelReason}</p>
        ) : null}
      </section>

      {podeBaixar && aberto && emAberto ? (
        <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">Registrar baixa</h2>
          {/* O valor vem preenchido com o que FALTA: baixa total é o caso
              comum, e obrigar a redigitar o número é onde alguém erra. */}
          <form action={acaoDeBaixa} className="flex flex-col gap-3">
            <input type="hidden" name="documentId" value={titulo.id} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Data"
                name="settlementDate"
                type="date"
                required
                defaultValue={dataLocal()}
                error={baixa.campos?.settlementDate}
              />
              <Field
                label="Valor"
                name="amount"
                inputMode="decimal"
                required
                defaultValue={titulo.openAmount}
                hint="Menos que o total registra baixa parcial."
                error={baixa.campos?.amount}
              />
              <Field label="Conta bancária" error={baixa.campos?.bankAccountId}>
                {(controle) => (
                  <select
                    {...controle}
                    name="bankAccountId"
                    className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                  >
                    <option value="">Escolha</option>
                    {bancos.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                label="Ou conta contábil"
                hint="Quando o dinheiro não passa por banco cadastrado."
                error={baixa.campos?.financialAccountId}
              >
                {(controle) => (
                  <select
                    {...controle}
                    name="financialAccountId"
                    className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                  >
                    <option value="">Nenhuma</option>
                    {analiticas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                label="Desconto"
                name="discount"
                inputMode="decimal"
                hint="Não abate o principal: é despesa própria."
                error={baixa.campos?.discount}
              />
              <Field label="Conta do desconto" error={baixa.campos?.discountAccountId}>
                {(controle) => (
                  <select
                    {...controle}
                    name="discountAccountId"
                    className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                  >
                    <option value="">Nenhuma</option>
                    {analiticas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                label="Juros"
                name="interest"
                inputMode="decimal"
                hint="Não soma ao principal: é receita própria."
                error={baixa.campos?.interest}
              />
              <Field label="Conta dos juros" error={baixa.campos?.interestAccountId}>
                {(controle) => (
                  <select
                    {...controle}
                    name="interestAccountId"
                    className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                  >
                    <option value="">Nenhuma</option>
                    {analiticas.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <Field label="Observações" name="notes" />
            <div>
              <Button type="submit" busy={baixando}>
                Registrar baixa
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg">Baixas</h2>
        <Tabela
          titulo="Baixas e estornos do título"
          colunas={colunas}
          linhas={titulo.baixas}
          chave={(b) => b.id}
          vazio="Nenhuma baixa ainda."
        />
      </section>

      {podeEstornar && aberto && Number.parseFloat(titulo.settledAmount) === 0 ? (
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">Cancelar título</h2>
          <p className="text-sm text-text-muted">
            Encerra o documento. Um título com baixa não pode ser cancelado — estorne as baixas
            antes.
          </p>
          <form action={acaoDeCancelar} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="documentId" value={titulo.id} />
            <Field
              label="Motivo"
              name="reason"
              required
              className="min-w-0 grow"
              error={cancelamento.campos?.reason}
            />
            <Button type="submit" variant="ghost" busy={cancelando}>
              Cancelar título
            </Button>
          </form>
        </section>
      ) : null}
    </div>
  );
}

/** A baixa já foi estornada? O estorno aponta para ela por `reversesId`. */
function temEstorno(baixas: readonly BaixaRegistrada[], id: string): boolean {
  return baixas.some((b) => b.reversesId === id);
}

function Valor({ rotulo, valor }: { readonly rotulo: string; readonly valor: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-text-muted">{rotulo}</span>
      <span className="nx-numeric">{valor}</span>
    </div>
  );
}
