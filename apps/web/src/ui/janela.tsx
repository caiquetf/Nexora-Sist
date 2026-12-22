"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/**
 * Uma janela por cima da tela: receber, gaveta, fechar o caixa.
 *
 * E o que o sistema que a loja ja usa faz, e e o que tira da tela principal o
 * que nao e usado a cada venda. A tela do caixa mostra a venda; o resto abre
 * quando alguem pede, e some depois.
 *
 * `div` com `role="dialog"`, e nao `<dialog>` com `showModal()`: o jsdom dos
 * testes nao implementa `showModal`, e um componente que so funciona no
 * navegador de verdade e um componente que nao tem teste.
 */
export function Janela({
  titulo,
  aberta,
  aoFechar,
  children,
  largura = "max-w-lg",
}: {
  readonly titulo: string;
  readonly aberta: boolean;
  readonly aoFechar: () => void;
  readonly children: ReactNode;
  readonly largura?: string;
}) {
  const id = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const corpo = useRef<HTMLDivElement>(null);
  // O que tinha o foco antes de abrir: ao fechar, ele volta para la (no caixa,
  // e o campo do codigo de barras - a proxima bipada nao pode cair no vazio).
  const anterior = useRef<HTMLElement | null>(null);
  // Por ref, e nao na lista de dependencias: quem chama passa uma funcao nova a
  // cada render, e o efeito rodaria de novo a cada tecla - devolvendo o foco ao
  // primeiro campo no meio da digitacao.
  const fechar = useRef(aoFechar);
  fechar.current = aoFechar;

  useEffect(() => {
    if (!aberta) return;
    anterior.current = document.activeElement as HTMLElement | null;
    // O primeiro campo da janela recebe o foco; sem campo, a propria janela.
    // Procura no CORPO, e nao na janela toda: o primeiro botao da janela e o
    // "fechar" do cabecalho, e o Enter do operador fecharia o Receber.
    const primeiro = corpo.current?.querySelector<HTMLElement>(
      "input:not([type=hidden]), select, textarea, button",
    );
    (primeiro ?? caixa.current)?.focus();
    function tecla(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        fechar.current();
      }
    }
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("keydown", tecla);
      anterior.current?.focus();
    };
  }, [aberta]);

  if (!aberta) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-3 sm:items-center">
      <div
        ref={caixa}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
        className={`w-full ${largura} rounded-xl border border-border bg-surface shadow-xl`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 id={id} className="text-lg font-semibold">
            {titulo}
          </h2>
          <button
            type="button"
            onClick={aoFechar}
            aria-label="Fechar janela"
            className="grid size-11 place-items-center rounded-md hover:bg-background"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        <div ref={corpo} className="p-4">
          {children}
        </div>
      </div>
    </div>
  );
}
