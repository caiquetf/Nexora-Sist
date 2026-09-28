"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Aviso, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, comChave, type EstadoDeFormulario } from "../../../lib/formulario";
import type { VendaDetalhe } from "./tipos";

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
 * O orçamento.
 *
 * Os itens sao listas paralelas - `items.productCode` repetido N vezes -, que e
 * o que um `<form>` sem JavaScript consegue enviar. A tela precisa funcionar
 * assim: a rede de uma loja cai e o vendedor continua com o cliente na frente.
 *
 * Cada linha carrega uma CHAVE propria em vez de ser identificada pelo indice:
 * os campos sao nao controlados, e com `key={indice}` remover a linha do meio
 * faz o React reaproveitar o no da seguinte - o que a pessoa digitou fica
 * deslocado, e o item apagado nao e o que ela removeu.
 */
export function FormularioDeVenda({
  venda,
  clientes,
  depositos,
  filiais,
  podeDarDesconto,
  acao,
}: {
  readonly venda?: VendaDetalhe;
  readonly clientes: readonly Opcao[];
  readonly depositos: readonly Opcao[];
  readonly filiais: readonly Opcao[];
  readonly podeDarDesconto: boolean;
  readonly acao: Acao;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  // O cliente e o deposito DESTE documento entram na lista mesmo que nao
  // estejam nela: o cliente pode ter caido fora dos primeiros duzentos, e o
  // deposito pode ter sido desativado depois do orcamento. Um `<select>` cujo
  // `defaultValue` nao casa com opcao nenhuma aparece vazio - e salvar trocaria
  // o cliente, ou tiraria o deposito, sem ninguem pedir (CLAUDE.md, defeito 3).
  const opcoesDeCliente =
    venda && !clientes.some((c) => c.id === venda.customerId)
      ? [{ id: venda.customerId, rotulo: venda.customerName }, ...clientes]
      : clientes;
  const opcoesDeDeposito =
    venda?.warehouseId && !depositos.some((d) => d.id === venda.warehouseId)
      ? [{ id: venda.warehouseId, rotulo: "(depósito desativado ou removido)" }, ...depositos]
      : depositos;

  const [itens, definirItens] = useState<readonly LinhaDeItem[]>(() =>
    venda?.items.length
      ? venda.items.map((i) =>
          comChave({
            productCode: i.description.split(" — ")[0] ?? "",
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            discount: i.discount,
          }),
        )
      : [comChave(vazia())],
  );

  // Editar um documento com desconto exige a permissao de conceder desconto: os
  // campos somem sem ela, o formulario iria vazio, e salvar apagaria o desconto
  // que a gerencia aprovou. A API recusa; aqui a pessoa fica sabendo ANTES de
  // digitar, em vez de perder o que preencheu.
  const descontoTravado = Boolean(venda) && !podeDarDesconto && temDesconto(venda);

  return (
    <form action={enviar} className="flex flex-col gap-6">
      <Aviso estado={estado} />
      {venda ? <input type="hidden" name="orderId" value={venda.id} /> : null}

      {descontoTravado ? (
        <p
          role="status"
          className="rounded-lg border border-warning bg-warning p-3 text-sm text-warning-foreground"
        >
          Este orçamento tem desconto concedido, e só quem pode conceder desconto pode editá-lo.
          Peça a quem responde pelo resultado.
        </p>
      ) : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Documento</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {/* Sem `required`: o cliente pode vir pelo documento, logo abaixo.
              Com ele, o navegador barraria o envio antes de a acao ter a chance
              de resolver o documento. */}
          <Field label="Cliente" error={estado.campos?.customerId}>
            {(controle) => (
              <select
                {...controle}
                name="customerId"
                defaultValue={venda?.customerId ?? ""}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Escolha</option>
                {opcoesDeCliente.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.rotulo}
                  </option>
                ))}
              </select>
            )}
          </Field>

          {/* A lista traz os primeiros duzentos; num cadastro maior, o
              duzentos-e-um so e alcancavel por aqui, e a correspondencia e
              exata. */}
          <Field
            label="Ou o CPF/CNPJ do cliente"
            name="customerDocument"
            hint="Use quando ele não estiver na lista acima."
            error={estado.campos?.customerDocument}
          />

          <Field label="Filial" required error={estado.campos?.branchId}>
            {(controle) => (
              <select
                {...controle}
                name="branchId"
                required
                defaultValue={venda?.branchId ?? filiais[0]?.id ?? ""}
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
            hint="De onde a mercadoria sai quando a venda for concluída."
            error={estado.campos?.warehouseId}
          >
            {(controle) => (
              <select
                {...controle}
                name="warehouseId"
                defaultValue={venda?.warehouseId ?? ""}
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
            label="Comissão (%)"
            name="commissionRate"
            inputMode="decimal"
            defaultValue={venda?.commissionRate ?? ""}
            hint="Congelada quando a venda for concluída."
            error={estado.campos?.commissionRate}
          />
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
        {/* Codigo digitado - ou bipado -, e nao uma lista com o catalogo
            inteiro: numa instalacao com 200 mil produtos, os 200 primeiros
            escondem o resto. */}
        <p className="text-sm text-text-muted">
          Digite o código do produto ou o código de barras. O preço em branco usa o de tabela — e
          fica congelado neste documento.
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
            {podeDarDesconto ? (
              <Field
                label="Desconto"
                name="items.discount"
                inputMode="decimal"
                defaultValue={item.discount}
                error={estado.campos?.[`items.${i}.discount`]}
              />
            ) : (
              // Sem a permissao, o campo NAO aparece - e a API recusaria de
              // qualquer forma. Esconder aqui evita preencher para ser negado.
              <input type="hidden" name="items.discount" value="" />
            )}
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
        <h2 className="text-lg">Valores</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {podeDarDesconto ? (
            <Field
              label="Desconto"
              name="discount"
              inputMode="decimal"
              defaultValue={venda?.discount ?? ""}
              error={estado.campos?.discount}
            />
          ) : null}
          <Field
            label="Acréscimo"
            name="addition"
            inputMode="decimal"
            defaultValue={venda?.addition ?? ""}
            error={estado.campos?.addition}
          />
          <Field
            label="Frete"
            name="freight"
            inputMode="decimal"
            defaultValue={venda?.freight ?? ""}
            hint="Não entra na base da comissão."
            error={estado.campos?.freight}
          />
        </div>
        <Field label="Observações" error={estado.campos?.notes}>
          {(controle) => (
            <textarea
              {...controle}
              name="notes"
              rows={3}
              defaultValue={venda?.notes ?? ""}
              className="w-full rounded-md border border-border-control bg-surface px-3 py-2"
            />
          )}
        </Field>
      </section>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" busy={enviando} disabled={descontoTravado}>
          {venda ? "Salvar orçamento" : "Criar orçamento"}
        </Button>
        <Link href="/vendas" className="min-h-11 self-center text-sm hover:underline">
          Voltar
        </Link>
      </div>
    </form>
  );
}

/** O documento carrega desconto - no total ou em alguma linha? */
function temDesconto(venda?: VendaDetalhe): boolean {
  if (!venda) return false;
  return (
    Number.parseFloat(venda.discount) > 0 ||
    venda.items.some((i) => Number.parseFloat(i.discount) > 0)
  );
}

function vazia(): Omit<LinhaDeItem, "chave"> {
  return { productCode: "", quantity: "", unitPrice: "", discount: "" };
}
