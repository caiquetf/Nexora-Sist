"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../ui";
import type { ItemDeMenu } from "../lib/sessao-servidor";
import { Marca } from "./marca";
import { organizar, type Secao } from "./secoes";

/**
 * Navegacao principal: uma barra de menus no alto, como nos sistemas de balcao.
 *
 * Antes era uma coluna lateral com trinta e tantos itens sempre a vista - e a
 * primeira secao era "Administracao". A loja reclamou do mesmo jeito que se
 * reclama de balcao baguncado: "muita coisa aparecendo ao mesmo tempo". Na
 * barra, cada grupo fica fechado ate alguem clicar, e o caixa - o que se usa
 * o dia inteiro - tem botao proprio.
 *
 * Abaixo de 1024px a barra nao cabe: vira o botao de menu que abre a gaveta,
 * com as MESMAS secoes, na mesma ordem. Na gaveta cada secao tambem fica
 * fechada, e abre uma por vez: trinta itens empilhados num celular eram a
 * mesma bagunca da coluna antiga, so que mais estreita. A secao da pagina
 * atual ja abre aberta - quem esta em Produtos quer ver Cadastros.
 *
 * Os itens vem do SERVIDOR ja filtrados por licenca, ativacao e permissao. Este
 * componente nao decide o que aparece - so onde.
 */
export function Navegacao({
  itens,
  direita,
}: {
  readonly itens: readonly ItemDeMenu[];
  /** O que fica no canto direito da barra: empresa, tema, conta. */
  readonly direita?: ReactNode;
}) {
  const [gaveta, definirGaveta] = useState(false);
  const [aberto, definirAberto] = useState<string | null>(null);
  const caminho = usePathname();
  const barra = useRef<HTMLDivElement>(null);

  const { caixa, secoes } = organizar(itens);
  const marcado = maisEspecifico(caminho, [
    ...(caixa ? [caixa.href] : []),
    ...secoes.flatMap((s) => s.itens.map((i) => i.href)),
  ]);
  const secaoAtual = secoes.find((s) => s.itens.some((i) => i.href === marcado))?.id ?? null;
  const [naGaveta, definirNaGaveta] = useState<string | null>(secaoAtual);

  // Mudou de pagina: nada fica aberto por cima da tela nova, e a gaveta volta
  // a abrir na secao da pagina nova.
  useEffect(() => {
    definirAberto(null);
    definirGaveta(false);
    definirNaGaveta(secaoAtual);
  }, [caminho, secaoAtual]);

  // Clique fora fecha o menu aberto, e Esc tambem - devolvendo o foco ao botao,
  // para quem navega pelo teclado nao se perder no meio da pagina.
  useEffect(() => {
    if (!aberto) return;
    function fora(e: MouseEvent) {
      if (barra.current && !barra.current.contains(e.target as Node)) definirAberto(null);
    }
    function tecla(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      const botao = document.getElementById(`nx-menu-${aberto}`);
      definirAberto(null);
      botao?.focus();
    }
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", tecla);
    };
  }, [aberto]);

  const vazio = !caixa && secoes.length === 0;

  return (
    <>
      <div
        ref={barra}
        className="sticky top-0 z-30 flex min-h-14 items-center gap-2 border-b border-border bg-surface px-3"
      >
        <button
          type="button"
          onClick={() => definirGaveta(true)}
          aria-label="Abrir menu"
          aria-expanded={gaveta}
          aria-controls="nx-menu"
          className="grid size-11 shrink-0 place-items-center rounded-md border border-border-control lg:hidden"
        >
          <span aria-hidden="true">☰</span>
        </button>

        <Link href="/" aria-label="Início" className="shrink-0 rounded-md px-1">
          <Marca />
        </Link>

        <nav aria-label="Menu" className="ml-2 hidden items-center gap-1 lg:flex">
          {caixa ? (
            <Link
              href={caixa.href}
              aria-current={marcado === caixa.href ? "page" : undefined}
              className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              Caixa
            </Link>
          ) : null}
          {secoes.map((secao) => (
            <MenuDaBarra
              key={secao.id}
              secao={secao}
              aberto={aberto === secao.id}
              marcado={marcado}
              alternar={() => definirAberto((a) => (a === secao.id ? null : secao.id))}
            />
          ))}
        </nav>

        <div className="ml-auto flex min-w-0 items-center gap-2">{direita}</div>
      </div>

      {/* Fundo escurecido da gaveta. `aria-hidden`: fechar tambem esta no botao
          dentro dela, entao nao ha funcao exclusiva aqui para leitor de tela. */}
      {gaveta ? (
        <div
          aria-hidden="true"
          onClick={() => definirGaveta(false)}
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
        />
      ) : null}

      <nav
        id="nx-menu"
        aria-label="Navegação principal"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col gap-1 overflow-y-auto border-r border-border bg-surface p-3",
          "transition-transform duration-200 lg:hidden",
          gaveta ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="mb-2 flex items-center justify-between">
          <Marca />
          <button
            type="button"
            onClick={() => definirGaveta(false)}
            aria-label="Fechar menu"
            className="grid size-11 place-items-center rounded-md"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        {vazio ? (
          <p className="px-2 py-4 text-sm text-text-muted">
            Nenhum módulo ativo para esta empresa.
          </p>
        ) : null}

        {caixa ? (
          <Link
            href={caixa.href}
            onClick={() => definirGaveta(false)}
            aria-current={marcado === caixa.href ? "page" : undefined}
            className="mb-2 flex min-h-12 items-center justify-center rounded-md bg-primary px-3 font-semibold text-primary-foreground"
          >
            {caixa.label}
          </Link>
        ) : null}

        {secoes.map((secao) => {
          const aberta = naGaveta === secao.id;
          return (
            <div key={secao.id} className="flex flex-col gap-0.5">
              {/* Tamanho explicito: o estilo global de titulo deixava a secao
                  maior que a tela que ela abre. */}
              <h2 className="text-base">
                <button
                  type="button"
                  onClick={() => definirNaGaveta(aberta ? null : secao.id)}
                  aria-expanded={aberta}
                  aria-controls={`nx-gaveta-${secao.id}`}
                  className={cn(
                    "flex min-h-12 w-full items-center justify-between rounded-md px-3 text-left text-base font-semibold hover:bg-background",
                    aberta && "bg-background",
                  )}
                >
                  {secao.titulo}
                  <span aria-hidden="true" className="text-sm text-text-muted">
                    {aberta ? "▾" : "▸"}
                  </span>
                </button>
              </h2>
              {/* Fechada, a secao nao desenha os links: nem na tela, nem no Tab. */}
              {aberta ? (
                <div id={`nx-gaveta-${secao.id}`} className="mb-1 flex flex-col gap-0.5 pl-2">
                  {secao.itens.map((item) => (
                    <ItemDaLista
                      key={item.key}
                      item={item}
                      atual={item.href === marcado}
                      aoClicar={() => definirGaveta(false)}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </nav>
    </>
  );
}

function MenuDaBarra({
  secao,
  aberto,
  marcado,
  alternar,
}: {
  readonly secao: Secao;
  readonly aberto: boolean;
  readonly marcado: string | null;
  readonly alternar: () => void;
}) {
  // O grupo da pagina atual fica sublinhado com o menu FECHADO: a pessoa sabe
  // onde esta sem precisar abrir nada.
  const contemAtual = secao.itens.some((i) => i.href === marcado);
  return (
    <div className="relative">
      <button
        id={`nx-menu-${secao.id}`}
        type="button"
        onClick={alternar}
        aria-expanded={aberto}
        // O sublinhado so por cor nao chega a quem usa leitor de tela.
        aria-current={contemAtual ? "true" : undefined}
        aria-controls={`nx-painel-${secao.id}`}
        className={cn(
          "inline-flex min-h-10 items-center gap-1 rounded-md px-3 hover:bg-background",
          aberto && "bg-background",
          contemAtual &&
            "font-semibold underline decoration-primary decoration-2 underline-offset-8",
        )}
      >
        {secao.titulo}
        <span aria-hidden="true" className="text-xs text-text-muted">
          ▾
        </span>
      </button>
      {/* Os links so existem com o menu aberto: fechado, ele nao ocupa a tela,
          nem o leitor de tela, nem a ordem do Tab. */}
      {aberto ? (
        <div
          id={`nx-painel-${secao.id}`}
          className="absolute top-full left-0 z-40 mt-1 flex min-w-60 flex-col rounded-lg border border-border bg-surface p-1 shadow-lg"
        >
          {secao.itens.map((item) => (
            <ItemDaLista key={item.key} item={item} atual={item.href === marcado} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ItemDaLista({
  item,
  atual,
  aoClicar,
}: {
  readonly item: ItemDeMenu;
  readonly atual: boolean;
  readonly aoClicar?: () => void;
}) {
  return (
    <Link
      href={item.href}
      onClick={aoClicar}
      // `aria-current` diz onde a pessoa esta para quem nao ve o destaque de
      // cor - e cor sozinha nunca informa.
      aria-current={atual ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center rounded-md px-3 text-sm",
        atual
          ? "bg-primary text-primary-foreground font-semibold"
          : "text-text hover:bg-background",
      )}
    >
      {item.label}
    </Link>
  );
}

/**
 * So o item MAIS especifico fica marcado. Com prefixo simples, em
 * /estoque/quebras o "Saldo" (/estoque) acendia junto com "Quebras", e a
 * pessoa nao sabia em qual tela estava.
 */
function maisEspecifico(caminho: string, hrefs: readonly string[]): string | null {
  return hrefs
    .filter((href) => caminho === href || caminho.startsWith(`${href}/`))
    .reduce<string | null>(
      (melhor, href) => (!melhor || href.length > melhor.length ? href : melhor),
      null,
    );
}
