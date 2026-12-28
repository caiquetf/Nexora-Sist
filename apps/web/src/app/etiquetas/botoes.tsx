"use client";

import { Button } from "../../ui";

export function BotaoImprimir() {
  return (
    <Button type="button" onClick={() => window.print()}>
      Imprimir
    </Button>
  );
}
