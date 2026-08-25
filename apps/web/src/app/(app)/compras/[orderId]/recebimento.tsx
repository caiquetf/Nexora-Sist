"use client";

import { useActionState } from "react";
import { Aviso, Button, Field } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import { dinheiro, quantidadeLegivel, type CompraDetalhe } from "../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

interface Opcao {
  readonly id: string;
  readonly rotulo: string;
}

/**
 * A remessa que chegou.
 *
 * Cada item do pedido vira uma linha com a quantidade que FALTA ja sugerida -
 * porque o caso comum e chegar tudo, e digitar de novo o que o sistema ja sabe
 * e atrito puro. Quem recebe parcial apaga e corrige; quem recebe tudo confirma.
 *
 * As linhas ja recebidas por completo NAO aparecem: oferecer um campo que so
 * pode ser recusado e pior do que nao ofereces-lo.
 */
export function FormularioDeRecebimento({
  compra,
  depositos,
  acao,
  moeda,
}: {
  readonly compra: CompraDetalhe;
  readonly depositos: readonly Opcao[];
  readonly acao: Acao;
  readonly moeda: string;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);
  const pendentes = compra.items.filter((i) => Number.parseFloat(i.pendingQuantity) > 0);

  if (pendentes.length === 0) return null;

  return (
    <form
      action={enviar}
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
    >
      <Aviso estado={estado} />
      <input type="hidden" name="orderId" value={compra.id} />

      <div>
        <h2 className="text-lg">Registrar recebimento</h2>
        <p className="text-sm text-text-muted">
          O que chegou entra no estoque com o <strong>custo de aquisição</strong>: o preço da nota
          mais a parte que couber a cada item do frete, do seguro e das despesas, menos o desconto.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Depósito" required error={estado.campos?.warehouseId}>
          {(controle) => (
            <select
              {...controle}
              name="warehouseId"
              required
              // O deposito do pedido vem preenchido, e continua trocavel: uma
              // remessa pode ser desviada para outro deposito na chegada.
              defaultValue={compra.warehouseId ?? depositos[0]?.id ?? ""}
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            >
              {depositos.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.rotulo}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field
          label="Nota do fornecedor"
          name="supplierDocument"
          hint="O número que veio no papel."
          error={estado.campos?.supplierDocument}
        />

        <Field label="Data do recebimento" error={estado.campos?.receivedAt}>
          {(controle) => (
            <input
              {...controle}
              type="date"
              name="receivedAt"
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            />
          )}
        </Field>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm text-text-muted">O que chegou</legend>
        {pendentes.map((item, i) => (
          <div
            key={item.id}
            className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-4"
          >
            <input type="hidden" name="items.orderItemId" value={item.id} />
            <div className="flex flex-col justify-center sm:col-span-2">
              <span className="font-medium">{item.description}</span>
              <span className="text-sm text-text-muted">
                Faltam {quantidadeLegivel(item.pendingQuantity)} {item.unitCode} de{" "}
                {quantidadeLegivel(item.quantity)} — negociado a {dinheiro(item.unitPrice, moeda)}
              </span>
            </div>
            <Field
              label="Quantidade"
              name="items.quantity"
              inputMode="decimal"
              // O que falta ja sugerido: o caso comum e chegar tudo.
              defaultValue={quantidadeLegivel(item.pendingQuantity)}
              error={estado.campos?.[`items.${i}.quantity`]}
            />
            <Field
              label="Preço da nota"
              name="items.unitPrice"
              inputMode="decimal"
              // Em branco usa o negociado. O campo existe porque a nota manda:
              // recusar a diferenca obrigaria a cancelar o pedido e refaze-lo
              // para receber uma mercadoria que ja esta na porta.
              hint="Em branco usa o do pedido."
              error={estado.campos?.[`items.${i}.unitPrice`]}
            />
          </div>
        ))}
      </fieldset>

      <fieldset className="grid gap-3 sm:grid-cols-4">
        <legend className="text-sm text-text-muted">
          O que a nota cobrou além da mercadoria — é isto que forma o custo
        </legend>
        <Field label="Frete" name="freight" inputMode="decimal" error={estado.campos?.freight} />
        <Field
          label="Seguro"
          name="insurance"
          inputMode="decimal"
          error={estado.campos?.insurance}
        />
        <Field
          label="Outras despesas"
          name="otherCosts"
          inputMode="decimal"
          error={estado.campos?.otherCosts}
        />
        <Field
          label="Desconto"
          name="discount"
          inputMode="decimal"
          error={estado.campos?.discount}
        />
      </fieldset>

      <Field label="Observações" error={estado.campos?.notes}>
        {(controle) => (
          <textarea
            {...controle}
            name="notes"
            rows={2}
            className="w-full rounded-md border border-border-control bg-surface px-3 py-2"
          />
        )}
      </Field>

      <div>
        <Button type="submit" busy={enviando}>
          Registrar recebimento
        </Button>
      </div>
    </form>
  );
}
