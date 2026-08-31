"use client";

import Link from "next/link";
import { Badge, Tabela, type BadgeTone, type Coluna } from "../../../ui";
import {
  ROTULO_DA_SITUACAO,
  TOM_DA_SITUACAO,
  dinheiro,
  type DocumentoFiscal,
  type Situacao,
} from "./tipos";

const TOM: Readonly<Record<"neutro" | "aviso" | "bom" | "ruim", BadgeTone>> = Object.freeze({
  neutro: "neutral",
  aviso: "warning",
  bom: "success",
  ruim: "danger",
});

export function ListaDeNotas({
  notas,
  moeda,
  filtrada,
}: {
  readonly notas: readonly DocumentoFiscal[];
  readonly moeda: string;
  readonly filtrada: boolean;
}) {
  const colunas: readonly Coluna<DocumentoFiscal>[] = [
    {
      key: "numero",
      header: "Número",
      celula: (n) => (
        <Link href={`/fiscal/${n.id}`} className="font-medium hover:underline">
          {n.numero === null ? "sem número" : `${n.numero}`}
          <span className="text-text-muted"> · série {n.serie}</span>
        </Link>
      ),
    },
    {
      key: "situacao",
      header: "Situação",
      celula: (n) => (
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={TOM[TOM_DA_SITUACAO[n.situacao]]}>
            {ROTULO_DA_SITUACAO[n.situacao] ?? n.situacao}
          </Badge>
          {/* Homologacao nao tem valor fiscal, e quem olha a lista precisa
              saber disso sem abrir a nota. */}
          {n.ambiente === "2" ? <Badge tone="warning">homologação</Badge> : null}
        </span>
      ),
    },
    { key: "destinatario", header: "Destinatário", celula: (n) => n.destinatario ?? "—" },
    {
      key: "total",
      header: "Total",
      numerico: true,
      celula: (n) => dinheiro(n.total, moeda),
    },
  ];

  return (
    <Tabela
      titulo="Notas fiscais desta empresa"
      colunas={colunas}
      linhas={notas}
      chave={(n) => n.id}
      vazio={
        filtrada
          ? "Nenhuma nota nesta situação."
          : "Nenhuma nota emitida ainda. As notas nascem de uma venda concluída."
      }
    />
  );
}

export type { Situacao };
