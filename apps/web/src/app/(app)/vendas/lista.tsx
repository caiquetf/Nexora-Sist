"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Badge, Tabela, type BadgeTone, type Coluna } from "../../../ui";
import { ROTULO_DO_ESTADO, dinheiro, type VendaResumo } from "./tipos";

/** Cada estado tem tom proprio: o que se le de relance e a situacao. */
const TOM: Readonly<Record<string, BadgeTone>> = Object.freeze({
  quote: "neutral",
  confirmed: "info",
  fulfilled: "success",
  cancelled: "warning",
  returned: "danger",
});

export function ListaDeVendas({
  vendas,
  total,
  page,
  pageSize,
  moeda,
  filtrada,
}: {
  readonly vendas: readonly VendaResumo[];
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

  const colunas: readonly Coluna<VendaResumo>[] = [
    {
      key: "numero",
      header: "Número",
      // O numero de PEDIDO quando existe; ate la, o de orcamento. E o numero
      // que o cliente cita ao telefone.
      celula: (v) => <span className="font-mono text-xs">{v.orderNumber ?? v.quoteNumber}</span>,
    },
    {
      key: "customer",
      header: "Cliente",
      celula: (v) => (
        <Link href={`/vendas/${v.id}`} className="font-medium hover:underline">
          {v.customerName}
        </Link>
      ),
    },
    {
      key: "issuedAt",
      header: "Emitida",
      celula: (v) => new Date(v.issuedAt).toLocaleDateString("pt-BR"),
    },
    {
      key: "status",
      header: "Situação",
      celula: (v) => (
        <Badge tone={TOM[v.status] ?? "neutral"}>{ROTULO_DO_ESTADO[v.status] ?? v.status}</Badge>
      ),
    },
    {
      key: "total",
      header: "Total",
      numerico: true,
      celula: (v) => dinheiro(v.total, moeda),
    },
  ];

  return (
    <Tabela
      titulo="Vendas da empresa"
      colunas={colunas}
      linhas={vendas}
      chave={(v) => v.id}
      ocupado={carregando}
      filtrada={filtrada}
      vazio="Nenhuma venda ainda. Comece por um orçamento."
      vazioFiltrado="Nenhuma venda corresponde ao filtro."
      paginacao={{ page, pageSize, total, aoMudarPagina: irParaPagina }}
    />
  );
}
