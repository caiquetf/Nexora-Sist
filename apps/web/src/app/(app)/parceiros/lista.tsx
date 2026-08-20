"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Badge, Tabela, type Coluna } from "../../../ui";
import { documento as formatarDocumento } from "../../../lib/rotulos";
import { ROTULO_DE_PAPEL, type ParceiroResumo } from "./tipos";

/**
 * Clientes e fornecedores.
 *
 * O filtro por papel e a primeira coisa da tela porque e a primeira pergunta de
 * quem chega aqui: "meus clientes" e "meus fornecedores" sao duas listas na
 * cabeca do operador, mesmo sendo uma tabela so no banco.
 */
export function ListaDeParceiros({
  parceiros,
  total,
  page,
  pageSize,
  busca,
  papel,
  incluirInativos,
  podeGerenciar,
}: {
  readonly parceiros: readonly ParceiroResumo[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly busca: string;
  readonly papel: string;
  readonly incluirInativos: boolean;
  readonly podeGerenciar: boolean;
}) {
  const router = useRouter();
  const caminho = usePathname();
  const parametros = useSearchParams();
  const [carregando, iniciar] = useTransition();

  function irParaPagina(pagina: number): void {
    const proximos = new URLSearchParams(parametros.toString());
    proximos.set("page", String(pagina));
    iniciar(() => router.push(`${caminho}?${proximos.toString()}`));
  }

  const filtrada = busca.length > 0 || papel.length > 0 || incluirInativos;

  const colunas: readonly Coluna<ParceiroResumo>[] = [
    {
      key: "legalName",
      header: "Nome",
      celula: (p) => (
        <span className="flex flex-col">
          {podeGerenciar ? (
            <Link href={`/parceiros/${p.id}`} className="font-medium hover:underline">
              {p.legalName}
            </Link>
          ) : (
            <span className="font-medium">{p.legalName}</span>
          )}
          {/* O nome fantasia e como o operador chama o cliente; a razao social e
              como a nota o chama. Os dois juntos evitam a busca frustrada. */}
          {p.tradeName ? <span className="text-xs text-text-muted">{p.tradeName}</span> : null}
        </span>
      ),
    },
    {
      key: "document",
      header: "CNPJ / CPF",
      celula: (p) => (p.document ? formatarDocumento(p.document) : "—"),
    },
    {
      key: "roles",
      header: "Papel",
      celula: (p) => (
        <span className="flex flex-wrap gap-1">
          {p.roles.map((r) => (
            <Badge key={r} tone={r === "customer" ? "info" : "neutral"}>
              {ROTULO_DE_PAPEL[r] ?? r}
            </Badge>
          ))}
        </span>
      ),
    },
    { key: "phone", header: "Telefone", celula: (p) => p.phone ?? "—" },
    {
      key: "isActive",
      header: "Situação",
      celula: (p) => (
        // Cor nunca sozinha: o distintivo carrega o texto.
        <Badge tone={p.isActive ? "success" : "neutral"}>{p.isActive ? "Ativo" : "Inativo"}</Badge>
      ),
    },
  ];

  return (
    <Tabela
      titulo="Clientes e fornecedores desta empresa"
      colunas={colunas}
      linhas={parceiros}
      chave={(p) => p.id}
      ocupado={carregando}
      filtrada={filtrada}
      vazio="Nenhum cliente ou fornecedor cadastrado ainda."
      vazioFiltrado="Nenhum cadastro corresponde a este filtro."
      filtros={
        // `<form>` com `method="get"`: funciona sem JavaScript, e a busca fica
        // na URL - o operador manda o link do filtro para o colega.
        <form method="get" className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm sm:flex-none">
            <span className="text-text-muted">Buscar</span>
            <input
              type="search"
              name="search"
              defaultValue={busca}
              placeholder="Nome, documento ou fantasia"
              className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-72"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-text-muted">Papel</span>
            <select
              name="role"
              defaultValue={papel}
              className="min-h-11 rounded-md border border-border-control bg-surface px-3"
            >
              <option value="">Todos</option>
              <option value="customer">Clientes</option>
              <option value="supplier">Fornecedores</option>
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="includeInactive"
              value="1"
              defaultChecked={incluirInativos}
              className="size-4 rounded-sm border border-border-control accent-primary"
            />
            Incluir inativos
          </label>
          <button
            type="submit"
            className="min-h-11 rounded-md border border-border-control px-4 font-semibold hover:bg-background"
          >
            Buscar
          </button>
        </form>
      }
      paginacao={{ page, pageSize, total, aoMudarPagina: irParaPagina }}
      acoes={
        podeGerenciar
          ? (p) => (
              <Link
                href={`/parceiros/${p.id}`}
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
