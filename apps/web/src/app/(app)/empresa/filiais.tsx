"use client";

import Link from "next/link";
import type { BranchSummary } from "@nexora/contracts";
import { Badge, Tabela, type Coluna } from "../../../ui";
import { documento } from "../../../lib/rotulos";

/**
 * Filiais da empresa.
 *
 * Sem paginacao: filial e cadastro pequeno e estavel - uma rede grande tem
 * dezenas, nao milhares -, e paginar uma lista de doze linhas so acrescenta um
 * clique entre a pessoa e o que ela procura.
 */
export function ListaDeFiliais({
  filiais,
  podeGerenciar,
}: {
  readonly filiais: readonly BranchSummary[];
  readonly podeGerenciar: boolean;
}) {
  const colunas: readonly Coluna<BranchSummary>[] = [
    // O codigo entra na numeracao de documento: monoespacado, para que 0 e O
    // nao se confundam na conferencia.
    {
      key: "code",
      header: "Codigo",
      celula: (f) => <span className="font-mono">{f.code}</span>,
    },
    {
      key: "name",
      header: "Nome",
      celula: (f) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{f.name}</span>
          {f.isHeadquarters ? <Badge tone="info">Matriz</Badge> : null}
        </span>
      ),
    },
    { key: "document", header: "CNPJ / CPF", celula: (f) => documento(f.document) },
    {
      key: "isActive",
      header: "Situacao",
      celula: (f) => (
        <Badge tone={f.isActive ? "success" : "neutral"}>{f.isActive ? "Ativa" : "Inativa"}</Badge>
      ),
    },
  ];

  return (
    <Tabela
      titulo="Filiais desta empresa"
      colunas={colunas}
      linhas={filiais}
      chave={(f) => f.id}
      vazio="Esta empresa ainda nao tem filiais."
      acoes={
        podeGerenciar
          ? (f) => (
              <Link
                href={`/empresa/filiais/${f.id}`}
                className="inline-flex min-h-9 items-center rounded-md border border-border-control px-3 text-sm hover:bg-background"
              >
                Editar
              </Link>
            )
          : undefined
      }
    />
  );
}
