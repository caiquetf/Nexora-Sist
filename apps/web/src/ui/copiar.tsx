"use client";

import { useState } from "react";
import { Button, type ButtonVariant } from "./button";

/**
 * Copia um texto para a area de transferencia.
 *
 * Com o caminho antigo de reserva: `navigator.clipboard` so existe em contexto
 * seguro, e o celular que abre o sistema pela rede da loja (http://192.168...)
 * nao e um - la o botao nao faria nada, calado. O `execCommand` e obsoleto,
 * mas e o que funciona nesse caso.
 */
export async function copiarTexto(texto: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texto);
      return true;
    }
  } catch {
    // Permissao negada: tenta o caminho antigo abaixo.
  }
  const area = document.createElement("textarea");
  area.value = texto;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

export function BotaoCopiar({
  texto,
  rotulo = "Copiar",
  variant = "secondary",
}: {
  readonly texto: string;
  readonly rotulo?: string;
  readonly variant?: ButtonVariant;
}) {
  const [estado, setEstado] = useState<"parado" | "copiado" | "falhou">("parado");
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        type="button"
        variant={variant}
        onClick={async () => {
          setEstado((await copiarTexto(texto)) ? "copiado" : "falhou");
        }}
      >
        {rotulo}
      </Button>
      <span role="status" className="text-sm text-text-muted">
        {estado === "copiado" ? "Copiado." : null}
        {estado === "falhou" ? "Não deu para copiar: selecione o texto e use Ctrl+C." : null}
      </span>
    </span>
  );
}
