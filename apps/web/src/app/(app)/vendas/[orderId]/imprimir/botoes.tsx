"use client";

import { Button } from "../../../../../ui";

/** Imprimir, ou "Salvar como PDF" no mesmo dialogo - no celular, compartilhar. */
export function BotaoImprimir() {
  return (
    <Button type="button" onClick={() => window.print()}>
      Imprimir ou salvar PDF
    </Button>
  );
}
