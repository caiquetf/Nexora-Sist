"use client";

import { useActionState } from "react";
import {
  Aviso,
  Badge,
  Button,
  Field,
  Tabela,
  useUltimaResposta,
  type Coluna,
} from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import { dinheiro } from "../../vendas/tipos";
import {
  percentualParaCampo,
  rotuloDoAjuste,
  type ItemDaTabela,
  type TabelaDetalhada,
} from "../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

/**
 * A tabela: o ajuste geral e os precos fixos.
 *
 * Mudar a tabela vale para os PROXIMOS orcamentos. O que ja foi feito congelou
 * o preco do momento, e a tela diz isso para ninguem achar que corrigiu um
 * pedido mudando a tabela.
 */
export function FichaDaTabela({
  tabela,
  moeda,
  podeGerenciar,
  alterar,
  definirPreco,
  removerPreco,
}: {
  readonly tabela: TabelaDetalhada;
  readonly moeda: string;
  readonly podeGerenciar: boolean;
  readonly alterar: Acao;
  readonly definirPreco: Acao;
  readonly removerPreco: Acao;
}) {
  const [estadoAlterar, acaoAlterar, alterando] = useActionState(alterar, ESTADO_INICIAL);
  const [estadoPreco, acaoPreco, gravando] = useActionState(definirPreco, ESTADO_INICIAL);
  const [estadoRemover, acaoRemover, removendo] = useActionState(removerPreco, ESTADO_INICIAL);
  const ultimo = useUltimaResposta(estadoAlterar, estadoPreco, estadoRemover);

  const colunas: readonly Coluna<ItemDaTabela>[] = [
    {
      key: "sku",
      header: "Código",
      celula: (i) => <span className="font-mono text-xs">{i.sku}</span>,
    },
    { key: "nome", header: "Produto", celula: (i) => i.name },
    {
      key: "venda",
      header: "Preço de venda",
      numerico: true,
      celula: (i) => (i.salePrice ? dinheiro(i.salePrice, moeda) : "—"),
    },
    {
      key: "tabela",
      header: "Nesta tabela",
      numerico: true,
      celula: (i) => <strong>{dinheiro(i.price, moeda)}</strong>,
    },
    ...(podeGerenciar
      ? [
          {
            key: "acao",
            header: "",
            celula: (i: ItemDaTabela) => (
              <form action={acaoRemover}>
                <input type="hidden" name="tableId" value={tabela.id} />
                <input type="hidden" name="productId" value={i.productId} />
                <Button type="submit" size="sm" variant="ghost" busy={removendo}>
                  Retirar
                </Button>
              </form>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <Aviso estado={ultimo} />

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg">{rotuloDoAjuste(tabela.adjustmentPercent)}</h2>
          {tabela.isActive ? null : <Badge tone="warning">desativada</Badge>}
        </div>
        <p className="text-sm text-text-muted">
          {tabela.customerCount} cliente{tabela.customerCount === 1 ? " usa" : "s usam"} esta
          tabela. Mudanças valem para os próximos orçamentos; os já feitos mantêm o preço com que
          foram feitos.
          {tabela.isActive ? "" : " Desativada, os clientes dela compram pelo preço de venda."}
        </p>

        {podeGerenciar ? (
          <form action={acaoAlterar} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="tableId" value={tabela.id} />
            <Field
              label="Nome"
              name="name"
              required
              defaultValue={tabela.name}
              error={estadoAlterar.campos?.name}
            />
            <Field
              label="Ajuste sobre o preço de venda (%)"
              name="adjustmentPercent"
              inputMode="decimal"
              defaultValue={percentualParaCampo(tabela.adjustmentPercent)}
              hint="-10 é dez por cento abaixo."
              error={estadoAlterar.campos?.adjustmentPercent}
            />
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" name="isActive" defaultChecked={tabela.isActive} />
              Ativa
            </label>
            <Field label="Observação" name="notes" defaultValue={tabela.notes ?? ""} />
            <Button type="submit" variant="secondary" busy={alterando}>
              Salvar
            </Button>
          </form>
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg">Preços fixos</h2>
        <p className="text-sm text-text-muted">
          O preço fixo vence o ajuste: use para o produto cujo preço desta tabela não é um
          percentual redondo do preço de venda.
        </p>
        <Tabela
          titulo="Preços fixos"
          colunas={colunas}
          linhas={tabela.items}
          chave={(i) => i.productId}
          vazio="Nenhum preço fixo: todos os produtos seguem o ajuste da tabela."
        />
        {podeGerenciar ? (
          <form action={acaoPreco} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="tableId" value={tabela.id} />
            <Field
              label="Código ou código de barras"
              name="productCode"
              required
              error={estadoPreco.campos?.productCode}
            />
            <Field
              label="Preço nesta tabela"
              name="price"
              required
              inputMode="decimal"
              hint="Use ponto: 12.50"
              error={estadoPreco.campos?.price}
            />
            <Button type="submit" busy={gravando}>
              Gravar preço
            </Button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
