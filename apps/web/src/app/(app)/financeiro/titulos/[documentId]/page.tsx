import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../../../lib/listas";
import { ListasIncompletas } from "../../../../../shell/listas-incompletas";
import { mensagemDeRecusa } from "../../recusa";
import type { ContaBancaria, ContaContabil, TituloDetalhe } from "../../tipos";
import { FichaDoTitulo } from "./ficha";

export const metadata: Metadata = { title: "Título · NEXORA" };

export default async function TituloPage({
  params,
}: {
  readonly params: Promise<{ documentId: string }>;
}) {
  const { documentId } = await params;
  const [sessao, titulo, empresa, contas, bancos] = await Promise.all([
    exigirSessao(),
    chamarApi<TituloDetalhe>(`/finance/documents/${documentId}`),
    chamarApi<CompanySummary>("/companies/current"),
    chamarApi<ContaContabil[]>("/finance/accounts"),
    chamarApi<ContaBancaria[]>("/finance/bank-accounts"),
  ]);

  if (!titulo.ok) {
    return (
      <SemAcesso
        titulo="Título"
        mensagem={mensagemDeRecusa(titulo.error.code, titulo.error.message, "este título")}
        traceId={titulo.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Título {titulo.data.number}</h1>
        <Link href="/financeiro/titulos" className="min-h-11 self-center text-sm hover:underline">
          Voltar
        </Link>
      </header>

      {/* As contas alimentam a baixa. Sem elas o formulario abriria com as
          listas vazias, como se a empresa nao tivesse conta bancaria. */}
      <ListasIncompletas
        falhas={listasQueFalharam({
          "o plano de contas": contas,
          "a lista de contas bancárias": bancos,
        })}
      />

      <FichaDoTitulo
        titulo={titulo.data}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        contas={contas.ok ? contas.data : []}
        bancos={bancos.ok ? bancos.data : []}
        podeBaixar={pode(sessao, "finance.entry.post")}
        podeEstornar={pode(sessao, "finance.entry.reverse")}
      />
    </div>
  );
}
