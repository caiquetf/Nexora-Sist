/**
 * A marca NEXORA.
 *
 * Desenhada em SVG, e nao importada como imagem, por tres motivos praticos:
 * acompanha a cor do tema sem um arquivo por variante, escala sem borrar em
 * qualquer densidade de tela, e nao custa uma requisicao no primeiro
 * carregamento - que num ERP de balcao acontece numa rede ruim.
 *
 * Este e o UNICO lugar que desenha a marca. O simbolo e uma APROXIMACAO da
 * identidade recebida: o `N` diagonal com o no superior direito e o gradiente
 * azul para roxo. Quando o arquivo vetorial original estiver disponivel, ele
 * entra aqui e nada mais precisa mudar.
 */

"use client";

import { useId } from "react";

export function Marca({ compacta = false }: { readonly compacta?: boolean }) {
  /*
    Um id POR INSTANCIA, e nao uma constante de modulo. A navegacao desenha a
    marca duas vezes - a barra de celular e a gaveta - e com id repetido o
    `url(#...)` resolve sempre no PRIMEIRO do documento. No desktop esse
    primeiro esta dentro de um `lg:hidden`, ou seja, `display:none`, e o
    Chromium nao resolve servidor de pintura dentro de subarvore nao
    renderizada: o traco do `N` sumia e sobravam os dois pontos.

    `useId` traz caracteres que nao valem em id de fragmento (`:` no React 18,
    `«»` no 19), entao fica so o que e seguro.
  */
  const gradiente = `nx-marca-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <span className="inline-flex items-center gap-2">
      <svg
        viewBox="0 0 40 40"
        className="size-8 shrink-0"
        aria-hidden="true"
        focusable="false"
        role="presentation"
      >
        <defs>
          {/*
            Azul da operacao para o roxo da inovacao - a mesma leitura que a
            paleta faz das duas cores. O gradiente vai do canto inferior
            esquerdo ao superior direito, acompanhando a diagonal do simbolo.
          */}
          <linearGradient id={gradiente} x1="0" y1="1" x2="1" y2="0">
            {/*
              `style`, e nao o atributo `stop-color`: atributo de apresentacao
              do SVG e XML, e nao resolve `var()`. Com o atributo, o gradiente
              nascia sem cor nenhuma e o traco do `N` simplesmente nao aparecia -
              restavam os dois pontos soltos na tela.
            */}
            <stop offset="0%" style={{ stopColor: "var(--nx-c-accent)" }} />
            <stop offset="55%" style={{ stopColor: "var(--nx-c-primary)" }} />
            <stop offset="100%" style={{ stopColor: "var(--nx-c-primary-subtle)" }} />
          </linearGradient>
        </defs>

        {/* As duas hastes e a diagonal do `N`, em traco unico e continuo. */}
        <path
          d="M9 32 V11 L31 29 V13"
          fill="none"
          stroke={`url(#${gradiente})`}
          strokeWidth="5.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Os dois nos: o que conecta, embaixo, e o que evolui, em cima. */}
        <circle cx="9" cy="32" r="3.6" style={{ fill: "var(--nx-c-accent)" }} />
        <circle cx="31" cy="10" r="3.2" style={{ fill: "var(--nx-c-primary-subtle)" }} />
      </svg>

      {compacta ? null : (
        <span className="flex flex-col leading-none">
          <span className="text-lg font-extrabold tracking-tight">NEXORA</span>
          {/*
            O descritor abaixo do nome, como na identidade. `tracking-wide` e
            tamanho menor: ele acompanha a marca, nao compete com ela.
          */}
          <span className="text-[0.5rem] font-semibold tracking-[0.35em] text-text-muted">ERP</span>
        </span>
      )}
      <span className="sr-only">NEXORA ERP</span>
    </span>
  );
}
