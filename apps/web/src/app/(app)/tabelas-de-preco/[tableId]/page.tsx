import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { alterarTabela, definirPrecoFixo, removerPrecoFixo } from "../acoes";
import { FichaDaTabela } from "./ficha";
import type { TabelaDetalhada } from "../tipos";

export const metadata: Metadata = { title: "Tabela de preço · NEXORA" };

export default async function TabelaPage({
  params,
}: {
  readonly params: Promise<{ tableId: string }>;
}) {
  const { tableId } = await params;
  const [sessao, tabela, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<TabelaDetalhada>(`/registry/price-tables/${tableId}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);
  if (!tabela.ok) notFound();

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">{tabela.data.name}</h1>
        <Link href="/tabelas-de-preco" className="min-h-11 self-center text-sm hover:underline">
          Todas as tabelas
        </Link>
      </header>
      <FichaDaTabela
        tabela={tabela.data}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        podeGerenciar={pode(sessao, "registry.product.manage")}
        alterar={alterarTabela}
        definirPreco={definirPrecoFixo}
        removerPreco={removerPrecoFixo}
      />
    </div>
  );
}
