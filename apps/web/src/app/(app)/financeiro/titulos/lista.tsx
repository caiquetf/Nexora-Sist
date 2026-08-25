"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Badge, Paginacao, Tabela, type BadgeTone, type Coluna } from "../../../../ui";
import {
  ROTULO_DA_ESPECIE,
  ROTULO_DA_SITUACAO,
  data,
  dinheiro,
  urgencia,
  type TituloResumo,
} from "../tipos";

const TOM: Readonly<Record<string, BadgeTone>> = Object.freeze({
  open: "info",
  partial: "warning",
  settled: "success",
  cancelled: "neutral",
});

export function ListaDeTitulos({
  titulos,
  total,
  page,
  pageSize,
  moeda,
  nomeDoParceiro,
}: {
  readonly titulos: readonly TituloResumo[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly moeda: string;
  readonly nomeDoParceiro: ReadonlyMap<string, string>;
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

  const colunas: readonly Coluna<TituloResumo>[] = [
    {
      key: "number",
      header: "Documento",
      celula: (t) => (
        <Link href={`/financeiro/titulos/${t.id}`} className="font-mono text-xs hover:underline">
          {t.number}
        </Link>
      ),
    },
    {
      key: "kind",
      header: "Espécie",
      celula: (t) => ROTULO_DA_ESPECIE[t.kind] ?? t.kind,
    },
    {
      key: "partner",
      header: "Parceiro",
      celula: (t) => nomeDoParceiro.get(t.partnerId) ?? "(removido do cadastro)",
    },
    {
      key: "dueDate",
      header: "Vencimento",
      celula: (t) => {
        const quando = urgencia(t.dueDate, t.status);
        return (
          <span
            className={
              quando === "vencido"
                ? "font-semibold text-danger"
                : quando === "hoje"
                  ? "font-semibold"
                  : undefined
            }
          >
            {data(t.dueDate)}
            {/* O vencido diz que venceu, e nao apenas muda de cor: cor sozinha
                nao chega a quem nao a distingue. */}
            {quando === "vencido" ? " (vencido)" : quando === "hoje" ? " (hoje)" : ""}
          </span>
        );
      },
    },
    {
      key: "amount",
      header: "Valor",
      numerico: true,
      celula: (t) => dinheiro(t.amount, moeda),
    },
    {
      key: "openAmount",
      header: "Em aberto",
      numerico: true,
      celula: (t) => dinheiro(t.openAmount, moeda),
    },
    {
      key: "status",
      header: "Situação",
      celula: (t) => (
        <Badge tone={TOM[t.status] ?? "neutral"}>{ROTULO_DA_SITUACAO[t.status] ?? t.status}</Badge>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Tabela
        titulo="Títulos"
        colunas={colunas}
        linhas={titulos}
        chave={(t) => t.id}
        vazio="Nenhum título com esses filtros."
      />
      <Paginacao
        total={total}
        page={page}
        pageSize={pageSize}
        ocupado={carregando}
        aoMudarPagina={irParaPagina}
      />
    </div>
  );
}
