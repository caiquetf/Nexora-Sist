"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Badge, Tabela, type BadgeTone, type Coluna } from "../../../ui";
import { ROTULO_DO_ESTADO, dinheiro, type CompraResumo } from "./tipos";

/** Cada estado tem tom proprio: o que se le de relance e a situacao. */
const TOM: Readonly<Record<string, BadgeTone>> = Object.freeze({
  quote: "neutral",
  ordered: "info",
  // Parcial e o estado que pede acao - falta mercadoria a caminho -, e por isso
  // ele nao se confunde com o recebido.
  partially_received: "warning",
  received: "success",
  cancelled: "danger",
});

export function ListaDeCompras({
  compras,
  total,
  page,
  pageSize,
  moeda,
  filtrada,
}: {
  readonly compras: readonly CompraResumo[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly moeda: string;
  readonly filtrada: boolean;
}) {
  const router = useRouter();
  const caminho = usePathname();
  const parametros = useSearchParams();
  const [carregando, iniciar] = useTransition();

  function irParaPagina(proxima: number): void {
    const busca = new URLSearchParams(parametros.toString());
    busca.set("page", String(proxima));
    iniciar(() => router.push(`${caminho}?${busca.toString()}`));
  }

  const colunas: readonly Coluna<CompraResumo>[] = [
    {
      key: "numero",
      header: "Número",
      // O numero de PEDIDO quando existe; ate la, o de cotacao. E o numero que
      // o fornecedor cita ao telefone.
      celula: (c) => <span className="font-mono text-xs">{c.orderNumber ?? c.quoteNumber}</span>,
    },
    {
      key: "supplier",
      header: "Fornecedor",
      celula: (c) => (
        <Link href={`/compras/${c.id}`} className="font-medium hover:underline">
          {c.supplierName}
        </Link>
      ),
    },
    {
      key: "issuedAt",
      header: "Emitida",
      celula: (c) => new Date(c.issuedAt).toLocaleDateString("pt-BR"),
    },
    {
      key: "expectedAt",
      header: "Previsão",
      celula: (c) =>
        c.expectedAt ? new Date(`${c.expectedAt}T00:00:00`).toLocaleDateString("pt-BR") : "—",
    },
    {
      key: "status",
      header: "Situação",
      celula: (c) => (
        <Badge tone={TOM[c.status] ?? "neutral"}>{ROTULO_DO_ESTADO[c.status] ?? c.status}</Badge>
      ),
    },
    {
      key: "total",
      header: "Total",
      numerico: true,
      celula: (c) => dinheiro(c.total, moeda),
    },
  ];

  return (
    <Tabela
      titulo="Compras da empresa"
      colunas={colunas}
      linhas={compras}
      chave={(c) => c.id}
      ocupado={carregando}
      filtrada={filtrada}
      vazio="Nenhuma compra ainda. Comece por uma cotação."
      vazioFiltrado="Nenhuma compra corresponde ao filtro."
      paginacao={{ page, pageSize, total, aoMudarPagina: irParaPagina }}
    />
  );
}
