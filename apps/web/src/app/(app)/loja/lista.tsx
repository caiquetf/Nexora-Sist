"use client";

import Link from "next/link";
import { Badge, Tabela, type BadgeTone, type Coluna } from "../../../ui";
import {
  ROTULO_DA_SITUACAO,
  TOM_DA_SITUACAO,
  dataHora,
  dinheiro,
  type PedidoNaLista,
} from "./tipos";

const TOM: Readonly<Record<"neutro" | "aviso" | "bom" | "ruim", BadgeTone>> = Object.freeze({
  neutro: "neutral",
  aviso: "warning",
  bom: "success",
  ruim: "danger",
});

export function ListaDePedidos({
  pedidos,
  moeda,
  filtrada,
}: {
  readonly pedidos: readonly PedidoNaLista[];
  readonly moeda: string;
  readonly filtrada: boolean;
}) {
  const colunas: readonly Coluna<PedidoNaLista>[] = [
    {
      key: "pedido",
      header: "Pedido",
      celula: (p) => (
        <Link href={`/loja/${p.id}`} className="font-medium hover:underline">
          {p.externalNumber ?? p.externalId}
        </Link>
      ),
    },
    {
      key: "situacao",
      header: "Situação",
      celula: (p) => (
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={TOM[TOM_DA_SITUACAO[p.status] ?? "neutro"]}>
            {ROTULO_DA_SITUACAO[p.status] ?? p.status}
          </Badge>
          {/* A divergencia de total precisa aparecer na LISTA. Escondida na
              ficha, ela so seria vista por quem ja decidiu abrir o pedido - e o
              pedido divergente e justamente o que alguem precisa abrir. */}
          {p.divergent ? <Badge tone="warning">total não confere</Badge> : null}
        </span>
      ),
    },
    { key: "cliente", header: "Cliente", celula: (p) => p.customerName },
    { key: "quando", header: "Recebido em", celula: (p) => dataHora(p.placedAt) },
    {
      key: "total",
      header: "Total",
      numerico: true,
      celula: (p) => dinheiro(p.total, moeda),
    },
  ];

  return (
    <Tabela
      titulo="Pedidos da loja"
      colunas={colunas}
      linhas={pedidos}
      chave={(p) => p.id}
      vazio={
        filtrada
          ? "Nenhum pedido nesta situação."
          : "Nenhum pedido ainda. Eles chegam pela vitrine ou pela integração com o marketplace."
      }
    />
  );
}
