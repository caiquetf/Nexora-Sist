"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import type { UserSummary } from "@nexora/contracts";
import { Badge, Button, Tabela, type Coluna } from "../../../ui";
import { dataHora, rotuloDePapel } from "../../../lib/rotulos";

/**
 * Listagem de usuarios.
 *
 * O estado da consulta - busca, pagina, inativos - vive na URL, e nao no
 * componente. Num ERP isso deixa de ser preferencia: o suporte pede "me manda o
 * link do que voce esta vendo", e o link precisa reproduzir a tela. De quebra, o
 * botao voltar do navegador passa a funcionar como a pessoa espera.
 *
 * A busca e um formulario GET comum: funciona antes de o JavaScript carregar e,
 * como ele nao envia `page`, toda busca nova recomeca na primeira pagina - o que
 * evita o classico "nao achei nada" causado por continuar na pagina 7.
 */
export function ListaDeUsuarios({
  usuarios,
  total,
  page,
  pageSize,
  busca,
  incluirInativos,
  podeGerenciar,
}: {
  readonly usuarios: readonly UserSummary[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly busca: string;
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

  const colunas: readonly Coluna<UserSummary>[] = [
    {
      key: "name",
      header: "Nome",
      celula: (u) =>
        podeGerenciar ? (
          <Link href={`/usuarios/${u.id}`} className="font-medium hover:underline">
            {u.name}
          </Link>
        ) : (
          <span className="font-medium">{u.name}</span>
        ),
    },
    { key: "email", header: "E-mail", celula: (u) => u.email },
    { key: "role", header: "Papel", celula: (u) => rotuloDePapel(u.role) },
    {
      key: "isActive",
      header: "Situação",
      celula: (u) => (
        // Cor nunca sozinha: o distintivo carrega o texto.
        <Badge tone={u.isActive ? "success" : "neutral"}>{u.isActive ? "Ativo" : "Inativo"}</Badge>
      ),
    },
    {
      key: "lastLoginAt",
      header: "Último acesso",
      celula: (u) => dataHora(u.lastLoginAt),
      numerico: true,
    },
  ];

  return (
    <Tabela
      titulo="Usuários com acesso a esta empresa"
      colunas={colunas}
      linhas={usuarios}
      chave={(u) => u.id}
      ocupado={carregando}
      filtrada={busca.length > 0 || incluirInativos}
      vazio="Nenhum usuário além de você tem acesso a esta empresa."
      vazioFiltrado="Nenhum usuário corresponde a esta busca."
      filtros={
        <form method="get" className="flex flex-wrap items-end gap-3">
          <label className="flex w-full min-w-0 flex-col gap-1 sm:w-auto sm:flex-1">
            <span className="text-sm font-medium">Buscar</span>
            <input
              type="search"
              name="search"
              defaultValue={busca}
              placeholder="Nome ou e-mail"
              className="min-h-11 min-w-0 rounded-md border border-border-control bg-surface px-3"
            />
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
          <Button type="submit" variant="secondary">
            Buscar
          </Button>
        </form>
      }
      paginacao={{ page, pageSize, total, aoMudarPagina: irParaPagina }}
      acoes={
        podeGerenciar
          ? (u) => (
              <Link
                href={`/usuarios/${u.id}`}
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
