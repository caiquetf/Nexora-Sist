"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { cn } from "../ui";
import type { ItemDeMenu } from "../lib/sessao-servidor";
import { Marca } from "./marca";

/**
 * Navegacao lateral.
 *
 * Em tela larga fica sempre visivel. Abaixo de 1024px vira gaveta, e a gaveta e
 * o ponto do criterio de saida da fase: espremer o menu ao lado do conteudo em
 * 360px deixaria as duas coisas ilegiveis.
 *
 * Os itens vem do SERVIDOR ja filtrados por licenca, ativacao e permissao. Este
 * componente nao decide o que aparece - so desenha.
 */
export function Navegacao({ itens }: { readonly itens: readonly ItemDeMenu[] }) {
  const [aberta, definirAberta] = useState(false);
  const caminho = usePathname();

  const grupos = agrupar(itens);

  // So o item MAIS especifico fica marcado. Com prefixo simples, em
  // /estoque/quebras o "Saldo" (/estoque) acendia junto com "Quebras", e a
  // pessoa nao sabia em qual tela estava.
  const marcado = grupos
    .flatMap(([, doGrupo]) => doGrupo.map((i) => i.href))
    .filter((href) => caminho === href || caminho.startsWith(`${href}/`))
    .reduce<string | null>(
      (melhor, href) => (!melhor || href.length > melhor.length ? href : melhor),
      null,
    );

  return (
    <>
      {/* Barra so de celular: o botao que abre a gaveta. */}
      <div className="flex items-center gap-2 border-b border-border bg-surface p-3 lg:hidden">
        <button
          type="button"
          onClick={() => definirAberta(true)}
          aria-label="Abrir menu"
          aria-expanded={aberta}
          aria-controls="nx-menu"
          className="grid size-11 place-items-center rounded-md border border-border-control"
        >
          <span aria-hidden="true">☰</span>
        </button>
        <Marca />
      </div>

      {/* Fundo escurecido. `aria-hidden`: fechar tambem esta no botao dentro da
          gaveta, entao nao ha funcao exclusiva aqui para um leitor de tela. */}
      {aberta ? (
        <div
          aria-hidden="true"
          onClick={() => definirAberta(false)}
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
        />
      ) : null}

      <nav
        id="nx-menu"
        aria-label="Navegação principal"
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col gap-1 overflow-y-auto border-r border-border bg-surface p-3",
          "transition-transform duration-200",
          // Fora da tela por padrao no celular; estatica a partir de 1024px.
          aberta ? "translate-x-0" : "-translate-x-full",
          "lg:static lg:translate-x-0",
        )}
      >
        <div className="mb-2 flex items-center justify-between">
          <Marca />
          <button
            type="button"
            onClick={() => definirAberta(false)}
            aria-label="Fechar menu"
            className="grid size-11 place-items-center rounded-md lg:hidden"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        {grupos.length === 0 ? (
          <p className="px-2 py-4 text-sm text-text-muted">
            Nenhum módulo ativo para esta empresa.
          </p>
        ) : null}

        {grupos.map(([grupo, doGrupo]) => (
          <div key={grupo} className="mt-2 flex flex-col gap-0.5">
            <h2 className="px-2 py-1 text-xs font-semibold tracking-wide text-text-muted uppercase">
              {grupo}
            </h2>
            {doGrupo.map((item) => {
              const atual = item.href === marcado;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  onClick={() => definirAberta(false)}
                  // `aria-current` diz onde a pessoa esta para quem nao ve o
                  // destaque de cor - e cor sozinha nunca informa.
                  aria-current={atual ? "page" : undefined}
                  className={cn(
                    "flex min-h-11 items-center rounded-md px-2 text-sm",
                    atual
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "text-text hover:bg-background",
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
    </>
  );
}

function agrupar(itens: readonly ItemDeMenu[]): [string, ItemDeMenu[]][] {
  const mapa = new Map<string, ItemDeMenu[]>();
  for (const item of itens) {
    const atual = mapa.get(item.group) ?? [];
    atual.push(item);
    mapa.set(item.group, atual);
  }
  return [...mapa.entries()];
}
