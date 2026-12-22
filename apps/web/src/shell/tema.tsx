"use client";

import { useEffect, useState } from "react";
import { Button } from "../ui";

export type Tema = "light" | "dark" | "system";
const CHAVE = "nx-tema";

/**
 * Script que roda ANTES da primeira pintura.
 *
 * Sem ele, quem escolheu o tema escuro ve a tela clara por um instante a cada
 * navegacao - o "flash" que denuncia interface mal montada e incomoda de
 * verdade quem trabalha no escuro. E o unico lugar do projeto com script inline,
 * e ele existe porque nao ha alternativa: qualquer coisa que espere o React
 * chega tarde demais.
 *
 * Nao ha segredo aqui - e a preferencia de tema, gravada pelo proprio navegador.
 */
export const SCRIPT_DE_TEMA = `
(function(){try{
  var t = localStorage.getItem(${JSON.stringify(CHAVE)});
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
}catch(e){}})();
`;

export function AlternadorDeTema() {
  const [tema, definirTema] = useState<Tema>("system");

  useEffect(() => {
    const guardado = localStorage.getItem(CHAVE);
    if (guardado === "light" || guardado === "dark") definirTema(guardado);
  }, []);

  function aplicar(proximo: Tema): void {
    definirTema(proximo);
    if (proximo === "system") {
      delete document.documentElement.dataset.theme;
      localStorage.removeItem(CHAVE);
    } else {
      document.documentElement.dataset.theme = proximo;
      localStorage.setItem(CHAVE, proximo);
    }
  }

  const proximo: Tema = tema === "dark" ? "light" : "dark";

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => aplicar(proximo)}
      // O rotulo diz o que VAI acontecer, e nao o estado atual: "tema escuro"
      // sozinho nao informa se liga ou desliga.
      aria-label={proximo === "dark" ? "Usar tema escuro" : "Usar tema claro"}
      title={proximo === "dark" ? "Usar tema escuro" : "Usar tema claro"}
    >
      {/* Desenhado, e nao o caractere "◐": a fonte da interface nao tem esse
          glifo, e no Windows ele aparecia como um "‹" solto ao lado da conta. */}
      <svg viewBox="0 0 20 20" className="size-5" aria-hidden="true" focusable="false">
        <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path
          d={
            proximo === "dark"
              ? "M10 2.5 A7.5 7.5 0 0 1 10 17.5 Z"
              : "M10 2.5 A7.5 7.5 0 0 0 10 17.5 Z"
          }
          fill="currentColor"
        />
      </svg>
    </Button>
  );
}
