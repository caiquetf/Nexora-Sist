"use client";

import { useActionState } from "react";
import { Aviso, Badge, Button, Field, Tabela, type BadgeTone, type Coluna } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import {
  ACAO_DO_ESTADO,
  ROTULO_DO_ESTADO,
  dinheiro,
  percentual,
  quantidadeLegivel,
  type EventoDaVenda,
  type LinhaDaVenda,
  type VendaDetalhe,
} from "../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

const TOM: Readonly<Record<string, BadgeTone>> = Object.freeze({
  quote: "neutral",
  confirmed: "info",
  fulfilled: "success",
  cancelled: "warning",
  returned: "danger",
});

/** O que cada passo faz - dito na tela, e nao apenas no manual. */
const EFEITO: Readonly<Record<string, string>> = Object.freeze({
  confirmed: "Reserva a mercadoria para o cliente. O estoque ainda não sai.",
  fulfilled: "Baixa o estoque do depósito escolhido.",
  cancelled: "Encerra o documento. Não mexe no estoque.",
  returned: "Devolve a mercadoria ao estoque. A venda continua no histórico.",
});

/** A retomada nao e uma transicao: e o efeito que faltou, e diz outra coisa. */
const RETOMADA = Object.freeze({
  acao: "Baixar o estoque agora",
  efeito:
    "Esta venda foi concluída, mas a mercadoria não chegou a sair do depósito — a baixa foi recusada. Nada saiu do estoque até aqui.",
});

export function FichaDaVenda({
  venda,
  moeda,
  podeMover,
  podeCancelar,
  mover,
}: {
  readonly venda: VendaDetalhe;
  readonly moeda: string;
  readonly podeMover: boolean;
  readonly podeCancelar: boolean;
  readonly mover: Acao;
}) {
  const [estado, acao, movendo] = useActionState(mover, ESTADO_INICIAL);

  const colunas: readonly Coluna<LinhaDaVenda>[] = [
    { key: "produto", header: "Produto", celula: (l) => l.description },
    {
      key: "quantity",
      header: "Quantidade",
      numerico: true,
      celula: (l) => `${quantidadeLegivel(l.quantity)} ${l.unitCode}`,
    },
    {
      key: "unitPrice",
      header: "Preço",
      numerico: true,
      celula: (l) => dinheiro(l.unitPrice, moeda),
    },
    {
      key: "discount",
      header: "Desconto",
      numerico: true,
      celula: (l) => (Number.parseFloat(l.discount) > 0 ? dinheiro(l.discount, moeda) : "—"),
    },
    { key: "total", header: "Total", numerico: true, celula: (l) => dinheiro(l.total, moeda) },
  ];

  const eventos: readonly Coluna<EventoDaVenda>[] = [
    {
      key: "quando",
      header: "Quando",
      celula: (e) => new Date(e.occurredAt).toLocaleString("pt-BR"),
    },
    {
      key: "para",
      header: "Passou a ser",
      celula: (e) => (
        <Badge tone={TOM[e.toStatus] ?? "neutral"}>
          {ROTULO_DO_ESTADO[e.toStatus] ?? e.toStatus}
        </Badge>
      ),
    },
    { key: "motivo", header: "Motivo", celula: (e) => e.reason ?? "—" },
  ];

  // Cancelar e devolver exigem permissao propria: desfazem compromisso ja
  // assumido com o cliente, e devolucao mexe no estoque.
  const disponiveis = venda.proximos.filter((destino) =>
    destino === "cancelled" || destino === "returned" ? podeCancelar : podeMover,
  );

  return (
    <div className="flex flex-col gap-4">
      <Aviso estado={estado} />

      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={TOM[venda.status] ?? "neutral"}>
          {ROTULO_DO_ESTADO[venda.status] ?? venda.status}
        </Badge>
        {venda.quoteNumber ? (
          <span className="font-mono text-xs text-text-muted">Orçamento {venda.quoteNumber}</span>
        ) : null}
        {venda.orderNumber ? (
          <span className="font-mono text-xs text-text-muted">Pedido {venda.orderNumber}</span>
        ) : null}
      </div>

      {venda.baixaPendente ? (
        <p
          role="status"
          className="rounded-lg border border-warning bg-warning p-3 text-sm text-warning-foreground"
        >
          Venda concluída, mas a mercadoria <strong>não saiu do depósito</strong>: a baixa foi
          recusada. Use “{RETOMADA.acao}” abaixo.
        </p>
      ) : null}

      <Tabela
        titulo="Itens da venda"
        colunas={colunas}
        linhas={venda.items}
        chave={(l) => l.id}
        vazio="Nenhum item."
      />

      <section className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4 text-sm">
        <Valor rotulo="Itens" valor={venda.itemsTotal} moeda={moeda} />
        {Number.parseFloat(venda.discount) > 0 ? (
          <Valor rotulo="Desconto" valor={`-${venda.discount}`} moeda={moeda} />
        ) : null}
        {Number.parseFloat(venda.addition) > 0 ? (
          <Valor rotulo="Acréscimo" valor={venda.addition} moeda={moeda} />
        ) : null}
        {Number.parseFloat(venda.freight) > 0 ? (
          <Valor rotulo="Frete" valor={venda.freight} moeda={moeda} />
        ) : null}
        <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
          <span>Total</span>
          <span className="nx-numeric">{dinheiro(venda.total, moeda)}</span>
        </div>
        {venda.commissionValue ? (
          <p className="text-text-muted">
            Comissão de {percentual(venda.commissionRate ?? "0")}%:{" "}
            {dinheiro(venda.commissionValue, moeda)} — não incide sobre o frete.
          </p>
        ) : null}
      </section>

      {disponiveis.length > 0 ? (
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">O que fazer agora</h2>
          <div className="flex flex-col gap-3">
            {disponiveis.map((destino) => (
              <form key={destino} action={acao} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="orderId" value={venda.id} />
                <input type="hidden" name="to" value={destino} />
                {destino === "cancelled" || destino === "returned" ? (
                  // O motivo e pedido onde ele importa: meses depois, "por que
                  // este pedido foi cancelado" e a pergunta que aparece.
                  <Field
                    label="Motivo"
                    name="reason"
                    className="min-w-0 grow"
                    error={estado.campos?.reason}
                  />
                ) : null}
                <Button
                  type="submit"
                  variant={destino === "cancelled" ? "ghost" : "primary"}
                  busy={movendo}
                >
                  {destino === "fulfilled" && venda.baixaPendente
                    ? RETOMADA.acao
                    : (ACAO_DO_ESTADO[destino] ?? destino)}
                </Button>
                <p className="w-full text-sm text-text-muted">
                  {destino === "fulfilled" && venda.baixaPendente
                    ? RETOMADA.efeito
                    : EFEITO[destino]}
                </p>
              </form>
            ))}
          </div>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg">Histórico</h2>
        <Tabela
          titulo="Transições do documento"
          colunas={eventos}
          linhas={venda.eventos}
          chave={(e) => `${e.toStatus}:${e.occurredAt}`}
          vazio="Sem transições."
        />
      </section>
    </div>
  );
}

function Valor({
  rotulo,
  valor,
  moeda,
}: {
  readonly rotulo: string;
  readonly valor: string;
  readonly moeda: string;
}) {
  return (
    <div className="flex justify-between">
      <span className="text-text-muted">{rotulo}</span>
      <span className="nx-numeric">{dinheiro(valor, moeda)}</span>
    </div>
  );
}
