"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Badge, Tabela, type Coluna } from "../../../../ui";
import { dataLegivel, dinheiro, type VendaResumo } from "../tipos";

export function ListaDeEncomendas({
  vendas,
  total,
  page,
  pageSize,
  hoje,
  moeda,
}: {
  readonly vendas: readonly VendaResumo[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  /** AAAA-MM-DD na loja, vindo do servidor: o relogio do navegador pode estar errado. */
  readonly hoje: string;
  readonly moeda: string;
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
      key: "prazo",
      header: "Prometido para",
      celula: (v) =>
        v.expectedDate ? (
          <span className="flex items-center gap-2">
            {dataLegivel(v.expectedDate)}
            {/* Comparacao de texto AAAA-MM-DD: a ordem do texto e a do calendario. */}
            {v.expectedDate < hoje ? <Badge tone="danger">atrasada</Badge> : null}
            {v.expectedDate === hoje ? <Badge tone="warning">hoje</Badge> : null}
          </span>
        ) : (
          <span className="text-text-muted">sem data</span>
        ),
    },
    {
      key: "numero",
      header: "Pedido",
      celula: (v) => <span className="font-mono text-xs">{v.orderNumber ?? v.quoteNumber}</span>,
    },
    {
      key: "cliente",
      header: "Cliente",
      celula: (v) => (
        <Link href={`/vendas/${v.id}`} className="font-medium hover:underline">
          {v.customerName}
        </Link>
      ),
    },
    { key: "total", header: "Total", numerico: true, celula: (v) => dinheiro(v.total, moeda) },
    {
      key: "sinal",
      header: "Sinal",
      numerico: true,
      celula: (v) =>
        Number.parseFloat(v.depositTotal) > 0 ? dinheiro(v.depositTotal, moeda) : "—",
    },
  ];

  return (
    <Tabela
      titulo="Encomendas em aberto"
      colunas={colunas}
      linhas={vendas}
      chave={(v) => v.id}
      ocupado={carregando}
      vazio="Nenhuma encomenda em aberto."
      paginacao={{ page, pageSize, total, aoMudarPagina: irParaPagina }}
    />
  );
}
