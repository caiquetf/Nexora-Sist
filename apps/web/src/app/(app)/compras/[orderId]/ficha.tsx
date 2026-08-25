"use client";

import { useActionState } from "react";
import { Aviso, Badge, Button, Field, Tabela, type BadgeTone, type Coluna } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import {
  ACAO_DO_ESTADO,
  ROTULO_DO_ESTADO,
  condicaoLegivel,
  dinheiro,
  quantidadeLegivel,
  type CompraDetalhe,
  type EventoDaCompra,
  type LinhaDaCompra,
  type RecebimentoResumo,
} from "../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

const TOM: Readonly<Record<string, BadgeTone>> = Object.freeze({
  quote: "neutral",
  ordered: "info",
  partially_received: "warning",
  received: "success",
  cancelled: "danger",
});

/** O que cada passo faz - dito na tela, e nao apenas no manual. */
const EFEITO: Readonly<Record<string, string>> = Object.freeze({
  ordered: "Registra o compromisso com o fornecedor. Nada entra no estoque ainda.",
  cancelled: "Encerra o pedido. O que já chegou continua no estoque.",
});

export function FichaDaCompra({
  compra,
  moeda,
  podeMover,
  podeCancelar,
  podeRetomar,
  mover,
  retomar,
}: {
  readonly compra: CompraDetalhe;
  readonly moeda: string;
  readonly podeMover: boolean;
  readonly podeCancelar: boolean;
  readonly podeRetomar: boolean;
  readonly mover: Acao;
  readonly retomar: Acao;
}) {
  const [estado, acao, movendo] = useActionState(mover, ESTADO_INICIAL);
  const [estadoRetomada, acaoRetomada, retomando] = useActionState(retomar, ESTADO_INICIAL);

  const colunas: readonly Coluna<LinhaDaCompra>[] = [
    { key: "produto", header: "Produto", celula: (l) => l.description },
    {
      key: "quantity",
      header: "Pedido",
      numerico: true,
      celula: (l) => `${quantidadeLegivel(l.quantity)} ${l.unitCode}`,
    },
    {
      key: "received",
      header: "Recebido",
      numerico: true,
      celula: (l) => quantidadeLegivel(l.receivedQuantity),
    },
    {
      key: "pending",
      header: "Falta",
      numerico: true,
      // O que falta e a coluna que o comprador procura: e ela que diz se cabe
      // cobrar o fornecedor.
      celula: (l) =>
        Number.parseFloat(l.pendingQuantity) > 0 ? (
          <strong>{quantidadeLegivel(l.pendingQuantity)}</strong>
        ) : (
          "—"
        ),
    },
    {
      key: "unitPrice",
      header: "Preço",
      numerico: true,
      celula: (l) => dinheiro(l.unitPrice, moeda),
    },
    { key: "total", header: "Total", numerico: true, celula: (l) => dinheiro(l.total, moeda) },
  ];

  const eventos: readonly Coluna<EventoDaCompra>[] = [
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

  // Cancelar exige permissao propria: desfaz um compromisso ja assumido com o
  // fornecedor, as vezes com mercadoria a caminho.
  const disponiveis = compra.proximos.filter((destino) =>
    destino === "cancelled" ? podeCancelar : podeMover,
  );
  const pendentes = compra.recebimentos.filter((r) => r.estoquePendente);

  return (
    <div className="flex flex-col gap-4">
      <Aviso estado={estado} />

      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={TOM[compra.status] ?? "neutral"}>
          {ROTULO_DO_ESTADO[compra.status] ?? compra.status}
        </Badge>
        {compra.quoteNumber ? (
          <span className="font-mono text-xs text-text-muted">Cotação {compra.quoteNumber}</span>
        ) : null}
        {compra.orderNumber ? (
          <span className="font-mono text-xs text-text-muted">Pedido {compra.orderNumber}</span>
        ) : null}
        <span className="text-xs text-text-muted">
          Pagamento: {condicaoLegivel(compra.paymentTerms)}
        </span>
      </div>

      {pendentes.length > 0 ? (
        <p
          role="status"
          className="rounded-lg border border-warning bg-warning p-3 text-sm text-warning-foreground"
        >
          {pendentes.length === 1
            ? "Um recebimento foi registrado"
            : `${pendentes.length} recebimentos foram registrados`}{" "}
          e a mercadoria <strong>não chegou a entrar no estoque</strong>: a entrada foi recusada.
          Use “Aplicar no estoque” na lista de recebimentos abaixo.
        </p>
      ) : null}

      <Tabela
        titulo="Itens do pedido"
        colunas={colunas}
        linhas={compra.items}
        chave={(l) => l.id}
        vazio="Nenhum item."
      />

      <section className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4 text-sm">
        <Valor rotulo="Itens" valor={compra.itemsTotal} moeda={moeda} />
        {Number.parseFloat(compra.discount) > 0 ? (
          <Valor rotulo="Desconto" valor={`-${compra.discount}`} moeda={moeda} />
        ) : null}
        {Number.parseFloat(compra.freight) > 0 ? (
          <Valor rotulo="Frete previsto" valor={compra.freight} moeda={moeda} />
        ) : null}
        {Number.parseFloat(compra.insurance) > 0 ? (
          <Valor rotulo="Seguro previsto" valor={compra.insurance} moeda={moeda} />
        ) : null}
        {Number.parseFloat(compra.otherCosts) > 0 ? (
          <Valor rotulo="Outras despesas previstas" valor={compra.otherCosts} moeda={moeda} />
        ) : null}
        <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
          <span>Total previsto</span>
          <span className="nx-numeric">{dinheiro(compra.total, moeda)}</span>
        </div>
        {/* PREVISTO, dito na tela: o custo real sai da nota do fornecedor, e
            confundir os dois faria alguem conferir o numero errado. */}
        <p className="text-text-muted">
          O custo que entra no estoque e o valor a pagar saem do que cada nota do fornecedor cobrar.
        </p>
      </section>

      {disponiveis.length > 0 ? (
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">O que fazer agora</h2>
          <div className="flex flex-col gap-3">
            {disponiveis.map((destino) => (
              <form key={destino} action={acao} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="orderId" value={compra.id} />
                <input type="hidden" name="to" value={destino} />
                {destino === "cancelled" ? (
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
                  {ACAO_DO_ESTADO[destino] ?? destino}
                </Button>
                <p className="w-full text-sm text-text-muted">{EFEITO[destino]}</p>
              </form>
            ))}
          </div>
        </section>
      ) : null}

      {compra.recebimentos.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg">Recebimentos</h2>
          <Aviso estado={estadoRetomada} />
          <div className="flex flex-col gap-3">
            {compra.recebimentos.map((r) => (
              <Recebimento
                key={r.id}
                recebimento={r}
                compra={compra}
                moeda={moeda}
                podeRetomar={podeRetomar}
                acaoRetomada={acaoRetomada}
                retomando={retomando}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg">Histórico</h2>
        <Tabela
          titulo="Transições do documento"
          colunas={eventos}
          linhas={compra.eventos}
          chave={(e) => `${e.toStatus}:${e.occurredAt}`}
          vazio="Sem transições."
        />
      </section>
    </div>
  );
}

/**
 * Uma remessa que chegou, com o custo de AQUISICAO de cada linha.
 *
 * O custo unitario aparece aqui, e nao so o preco: e ele que entrou no estoque,
 * e a diferenca em relacao ao preco do fornecedor e exatamente o frete rateado.
 * Sem mostra-lo, ninguem conseguiria explicar por que o custo medio do produto
 * subiu depois de um recebimento.
 */
function Recebimento({
  recebimento,
  compra,
  moeda,
  podeRetomar,
  acaoRetomada,
  retomando,
}: {
  readonly recebimento: RecebimentoResumo;
  readonly compra: CompraDetalhe;
  readonly moeda: string;
  readonly podeRetomar: boolean;
  readonly acaoRetomada: (dados: FormData) => void;
  readonly retomando: boolean;
}) {
  const porItem = new Map(compra.items.map((i) => [i.id, i]));

  return (
    <article className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4 text-sm">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-xs">{recebimento.receiptNumber}</span>
          <span className="text-text-muted">
            {new Date(recebimento.receivedAt).toLocaleString("pt-BR")}
          </span>
          {recebimento.supplierDocument ? (
            <span className="text-text-muted">Nota {recebimento.supplierDocument}</span>
          ) : null}
        </div>
        {recebimento.estoquePendente ? (
          <Badge tone="warning">Não aplicado ao estoque</Badge>
        ) : (
          <Badge tone="success">No estoque</Badge>
        )}
      </header>

      <ul className="flex flex-col gap-1">
        {recebimento.items.map((linha) => (
          <li key={linha.orderItemId} className="flex flex-wrap justify-between gap-2">
            <span>
              {porItem.get(linha.orderItemId)?.description ?? "(item do pedido)"} —{" "}
              {quantidadeLegivel(linha.quantity)}
            </span>
            <span className="nx-numeric text-text-muted">
              custo {dinheiro(linha.unitCost, moeda)} por unidade
            </span>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-2">
        <span className="text-text-muted">
          Mercadoria {dinheiro(recebimento.itemsTotal, moeda)}
          {Number.parseFloat(recebimento.freight) > 0
            ? ` + frete ${dinheiro(recebimento.freight, moeda)}`
            : ""}
          {Number.parseFloat(recebimento.insurance) > 0
            ? ` + seguro ${dinheiro(recebimento.insurance, moeda)}`
            : ""}
          {Number.parseFloat(recebimento.otherCosts) > 0
            ? ` + despesas ${dinheiro(recebimento.otherCosts, moeda)}`
            : ""}
          {Number.parseFloat(recebimento.discount) > 0
            ? ` − desconto ${dinheiro(recebimento.discount, moeda)}`
            : ""}
        </span>
        <strong className="nx-numeric">{dinheiro(recebimento.total, moeda)}</strong>
      </div>

      {recebimento.estoquePendente && podeRetomar ? (
        <form action={acaoRetomada} className="flex flex-wrap items-center gap-3 pt-2">
          <input type="hidden" name="receiptId" value={recebimento.id} />
          <input type="hidden" name="orderId" value={compra.id} />
          <Button type="submit" size="sm" busy={retomando}>
            Aplicar no estoque
          </Button>
          <span className="text-text-muted">
            A remessa está registrada e a mercadoria ainda não entrou. Aplicar de novo não duplica.
          </span>
        </form>
      ) : null}
    </article>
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
