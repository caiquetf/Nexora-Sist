"use client";

import { useState } from "react";
import { Button } from "../ui";
import { rotuloDePapel } from "../lib/rotulos";

/**
 * Identificacao de quem esta usando, e a saida.
 *
 * Mostra e-mail e papel porque num ERP e comum a mesma pessoa ter contas
 * diferentes - e sair da conta errada por engano custa retrabalho.
 */
export function Conta({
  email,
  role,
  companyName,
}: {
  readonly email: string;
  readonly role: string;
  readonly companyName: string;
}) {
  const [saindo, definirSaindo] = useState(false);

  async function sair(): Promise<void> {
    definirSaindo(true);
    // A falha e engolida de proposito, e nao por `finally`: `finally` redireciona
    // mas reemite a rejeicao, e promessa rejeitada solta derruba o handler global
    // de erro. Se a rota nao respondeu a sessao pode continuar de pe, mas travar
    // a pessoa na tela seria pior: num computador compartilhado ela precisa ao
    // menos conseguir sair e entrar com outra conta.
    await fetch("/session/logout", { method: "POST" }).catch(() => undefined);
    window.location.assign("/entrar");
  }

  return (
    <div className="flex items-center gap-3">
      <div className="hidden text-right sm:block">
        <p className="text-sm font-medium">{email}</p>
        <p className="text-xs text-text-muted">
          {/* O papel traduzido, e nao o valor cru da API: na listagem ele
              aparece como "Gerência" e aqui aparecia como "manager" - a mesma
              pessoa parecendo ter dois papeis diferentes na mesma tela. */}
          {companyName} · {rotuloDePapel(role)}
        </p>
      </div>
      <Button variant="secondary" size="sm" busy={saindo} onClick={() => void sair()}>
        Sair
      </Button>
    </div>
  );
}
