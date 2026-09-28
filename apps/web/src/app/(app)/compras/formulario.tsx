"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Aviso, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, comChave, type EstadoDeFormulario } from "../../../lib/formulario";
import type { CompraDetalhe } from "./tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

interface Opcao {
  readonly id: string;
  readonly rotulo: string;
}

interface LinhaDeItem {
  readonly chave: string;
  readonly productCode: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount: string;
}

/**
 * A cotação de compra.
 *
 * Os itens sao listas paralelas - `items.productCode` repetido N vezes -, que e
 * o que um `<form>` sem JavaScript consegue enviar.
 *
 * Cada linha carrega uma CHAVE propria em vez de ser identificada pelo indice:
 * os campos sao nao controlados, e com `key={indice}` remover a linha do meio
 * faz o React reaproveitar o no da seguinte - o que a pessoa digitou fica
 * deslocado, e o item apagado nao e o que ela removeu.
 */
export function FormularioDeCompra({
  compra,
  fornecedores,
  depositos,
  filiais,
  acao,
}: {
  readonly compra?: CompraDetalhe;
  readonly fornecedores: readonly Opcao[];
  readonly depositos: readonly Opcao[];
  readonly filiais: readonly Opcao[];
  readonly acao: Acao;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  // O fornecedor DESTE documento entra na lista, mesmo fora dos primeiros
  // duzentos. Sem isto, editar uma cotacao de um fornecedor que caiu da janela
  // mostrava o campo vazio, e salvar trocaria o fornecedor sem ninguem pedir -
  // ou, com o campo obrigatorio, travaria a edicao sem explicar por que.
  const opcoesDeFornecedor =
    compra && !fornecedores.some((f) => f.id === compra.supplierId)
      ? [{ id: compra.supplierId, rotulo: compra.supplierName }, ...fornecedores]
      : fornecedores;
  // O mesmo para o deposito desativado depois da cotacao: sem a opcao, o
  // campo aparecia em "Escolher depois", e salvar tirava o deposito do pedido.
  const opcoesDeDeposito =
    compra?.warehouseId && !depositos.some((d) => d.id === compra.warehouseId)
      ? [{ id: compra.warehouseId, rotulo: "(depósito desativado ou removido)" }, ...depositos]
      : depositos;

  const [itens, definirItens] = useState<readonly LinhaDeItem[]>(() =>
    compra?.items.length
      ? compra.items.map((i) =>
          comChave({
            productCode: i.description.split(" — ")[0] ?? "",
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            discount: i.discount,
          }),
        )
      : [comChave(vazia())],
  );

  return (
    <form action={enviar} className="flex flex-col gap-6">
      <Aviso estado={estado} />
      {compra ? <input type="hidden" name="orderId" value={compra.id} /> : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Documento</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {/* Sem `required`: o fornecedor pode vir pelo documento, logo abaixo.
              Com ele, o navegador barraria o envio antes de a acao ter a chance
              de resolver o documento - e a pessoa ficaria presa num campo que
              nao tem como preencher. */}
          <Field label="Fornecedor" error={estado.campos?.supplierId}>
            {(controle) => (
              <select
                {...controle}
                name="supplierId"
                defaultValue={compra?.supplierId ?? ""}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Escolha</option>
                {opcoesDeFornecedor.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.rotulo}
                  </option>
                ))}
              </select>
            )}
          </Field>

          {/* A lista traz os primeiros duzentos, e num cadastro maior o
              duzentos-e-um nao podia ser escolhido de jeito nenhum - a tela nao
              dizia isso, e quem procurava concluia que o fornecedor nao existe.
              O documento e a saida, e a correspondencia e exata. */}
          <Field
            label="Ou o CNPJ/CPF do fornecedor"
            name="supplierDocument"
            hint="Use quando ele não estiver na lista acima."
            error={estado.campos?.supplierDocument}
          />

          <Field label="Filial" required error={estado.campos?.branchId}>
            {(controle) => (
              <select
                {...controle}
                name="branchId"
                required
                defaultValue={compra?.branchId ?? filiais[0]?.id ?? ""}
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
            label="Depósito"
            hint="Para onde a mercadoria vai. Cada recebimento pode redirecioná-la."
            error={estado.campos?.warehouseId}
          >
            {(controle) => (
              <select
                {...controle}
                name="warehouseId"
                defaultValue={compra?.warehouseId ?? ""}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Escolher depois</option>
                {opcoesDeDeposito.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.rotulo}
                  </option>
                ))}
              </select>
            )}
          </Field>

          <Field
            label="Condição de pagamento"
            name="paymentTerms"
            defaultValue={compra?.paymentTerms ?? ""}
            // O formato e o que o comprador ja fala ao telefone. Sem cadastro de
            // condicoes: uma tabela seria mais uma tela para manter.
            hint='Dias separados por barra, como "30/60/90". Em branco é à vista.'
            error={estado.campos?.paymentTerms}
          />

          <Field label="Previsão de entrega" error={estado.campos?.expectedAt}>
            {(controle) => (
              <input
                {...controle}
                type="date"
                name="expectedAt"
                defaultValue={compra?.expectedAt ?? ""}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              />
            )}
          </Field>
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Itens</h2>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => definirItens([...itens, comChave(vazia())])}
          >
            Adicionar item
          </Button>
        </div>
        <p className="text-sm text-text-muted">
          Digite o código do produto ou o código de barras. O preço em branco usa o último custo
          conhecido — e fica congelado neste documento.
        </p>

        {itens.map((item, i) => (
          <fieldset
            key={item.chave}
            className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-5"
          >
            <legend className="px-1 text-sm text-text-muted">Item {i + 1}</legend>
            <Field
              label="Produto"
              name="items.productCode"
              mono
              defaultValue={item.productCode}
              className="sm:col-span-2"
              error={estado.campos?.[`items.${i}.productCode`]}
            />
            <Field
              label="Quantidade"
              name="items.quantity"
              inputMode="decimal"
              defaultValue={item.quantity}
              error={estado.campos?.[`items.${i}.quantity`]}
            />
            <Field
              label="Preço"
              name="items.unitPrice"
              inputMode="decimal"
              defaultValue={item.unitPrice}
              error={estado.campos?.[`items.${i}.unitPrice`]}
            />
            <Field
              label="Desconto"
              name="items.discount"
              inputMode="decimal"
              defaultValue={item.discount}
              error={estado.campos?.[`items.${i}.discount`]}
            />
            {itens.length > 1 ? (
              <div className="flex items-end sm:col-span-5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => definirItens(itens.filter((l) => l.chave !== item.chave))}
                >
                  Remover este item
                </Button>
              </div>
            ) : null}
          </fieldset>
        ))}
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Valores previstos</h2>
        {/* PREVISTOS, e o rotulo diz isso: o que entra no custo da mercadoria e
            no titulo a pagar e o que vier na nota do fornecedor, registrado no
            recebimento. Chamar estes campos de "frete" sem mais nada faria
            parecer que e sobre eles que o custo se forma. */}
        <p className="text-sm text-text-muted">
          O que foi negociado. O custo da mercadoria e o valor a pagar saem do que a nota do
          fornecedor cobrar, informado em cada recebimento.
        </p>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field
            label="Desconto"
            name="discount"
            inputMode="decimal"
            defaultValue={compra?.discount ?? ""}
            error={estado.campos?.discount}
          />
          <Field
            label="Frete"
            name="freight"
            inputMode="decimal"
            defaultValue={compra?.freight ?? ""}
            error={estado.campos?.freight}
          />
          <Field
            label="Seguro"
            name="insurance"
            inputMode="decimal"
            defaultValue={compra?.insurance ?? ""}
            error={estado.campos?.insurance}
          />
          <Field
            label="Outras despesas"
            name="otherCosts"
            inputMode="decimal"
            defaultValue={compra?.otherCosts ?? ""}
            error={estado.campos?.otherCosts}
          />
        </div>
        <Field label="Observações" error={estado.campos?.notes}>
          {(controle) => (
            <textarea
              {...controle}
              name="notes"
              rows={3}
              defaultValue={compra?.notes ?? ""}
              className="w-full rounded-md border border-border-control bg-surface px-3 py-2"
            />
          )}
        </Field>
      </section>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" busy={enviando}>
          {compra ? "Salvar cotação" : "Criar cotação"}
        </Button>
        <Link href="/compras" className="min-h-11 self-center text-sm hover:underline">
          Voltar
        </Link>
      </div>
    </form>
  );
}

function vazia(): Omit<LinhaDeItem, "chave"> {
  return { productCode: "", quantity: "", unitPrice: "", discount: "" };
}
