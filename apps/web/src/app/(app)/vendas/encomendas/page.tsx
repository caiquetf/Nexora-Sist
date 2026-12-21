import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { ListaDeEncomendas } from "./lista";
import { mensagemDeRecusa } from "../recusa";
import type { PaginaDeVendas } from "../tipos";

export const metadata: Metadata = { title: "Encomendas · NEXORA" };

/** Hoje no calendario da loja: "atrasada" e em relacao a Brasilia, e nao ao UTC. */
function hojeNaLoja(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

export default async function EncomendasPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const bruto = Array.isArray(params.page) ? params.page[0] : params.page;
  const page = Math.max(1, Number.parseInt(bruto ?? "1", 10) || 1);

  const [, lista, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<PaginaDeVendas>(`/sales/orders?encomendas=true&page=${page}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Encomendas"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message, "as encomendas")}
        traceId={lista.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl">Encomendas em aberto</h1>
          <p className="text-sm text-text-muted">
            Pedidos confirmados que ainda não foram entregues, pela data prometida — a mais próxima
            primeiro.
          </p>
        </div>
        <Link href="/vendas" className="min-h-11 self-center text-sm hover:underline">
          Todas as vendas
        </Link>
      </header>

      <ListaDeEncomendas
        vendas={lista.data.items}
        total={lista.data.total}
        page={lista.data.page}
        pageSize={lista.data.pageSize}
        hoje={hojeNaLoja()}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
      />
    </div>
  );
}
