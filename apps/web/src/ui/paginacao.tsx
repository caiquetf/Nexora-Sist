"use client";

import { Button } from "./button";

/**
 * Paginacao de uma listagem vinda do servidor.
 *
 * Mostra o intervalo ("26-50 de 312") e nao apenas o numero da pagina, porque
 * num ERP a pergunta e quase sempre quantitativa - quantos faltam conferir,
 * quantos sobraram do filtro - e o numero da pagina sozinho nao responde isso.
 *
 * Nao ha lista de paginas numeradas de proposito: com 300 paginas ela vira uma
 * fileira de numeros que ninguem acerta no celular. Quem precisa chegar a um
 * registro especifico usa a busca, que e o caminho mais curto de qualquer forma.
 */
export function Paginacao({
  page,
  pageSize,
  total,
  ocupado = false,
  aoMudarPagina,
}: {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly ocupado?: boolean;
  readonly aoMudarPagina: (pagina: number) => void;
}) {
  const ultima = Math.max(1, Math.ceil(total / pageSize));
  const primeiroDaPagina = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const ultimoDaPagina = Math.min(page * pageSize, total);

  return (
    <nav
      aria-label="Paginação"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-3 py-2"
    >
      {/* `aria-live`: quem navega por teclado descobre onde parou sem ter de
          procurar o texto na tela depois de cada clique. */}
      <p className="text-sm text-text-muted" aria-live="polite">
        {total === 0 ? (
          "Nenhum registro"
        ) : (
          <>
            <span className="nx-numeric">
              {primeiroDaPagina}-{ultimoDaPagina}
            </span>{" "}
            de <span className="nx-numeric">{total}</span>
          </>
        )}
      </p>
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="secondary"
          disabled={page <= 1 || ocupado}
          onClick={() => aoMudarPagina(page - 1)}
        >
          Anterior
        </Button>
        <span className="nx-numeric text-sm text-text-muted">
          {page} / {ultima}
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={page >= ultima || ocupado}
          onClick={() => aoMudarPagina(page + 1)}
        >
          Próxima
        </Button>
      </div>
    </nav>
  );
}
