import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { apiFetch } from "../../lib/api";
import { instalar } from "./acoes";
import { FormularioDeInstalacao } from "./formulario";

export const metadata: Metadata = { title: "Instalacao · NEXORA" };

/**
 * Instalacao inicial.
 *
 * Sem sessao, de propósito: e a unica tela do sistema que existe antes de haver
 * qualquer conta. A janela e a mesma da API - enquanto nao existir usuario -, e
 * quem decide e ela: perguntar aqui evita mostrar o formulario a quem receberia
 * 403 no envio, mas nao substitui a verificacao que acontece la, dentro da
 * transacao e sob trava.
 */
export default async function InstalacaoPage() {
  const status = await apiFetch<{ pending: boolean }>("/bootstrap/status");

  // A instalacao ja aconteceu: esta tela nao tem mais o que fazer, e deixa-la
  // acessivel so convidaria alguem a tentar criar um segundo proprietario.
  if (status.ok && !status.data.pending) redirect("/entrar");

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center gap-6 p-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Instalar o NEXORA</h1>
        <p className="text-sm text-text-muted">
          {status.ok
            ? "Preencha uma vez. Depois disto, esta tela deixa de existir."
            : "Nao foi possivel confirmar o estado da instalacao. Voce pode tentar mesmo assim; a verificacao definitiva acontece no servidor."}
        </p>
      </header>
      <div className="rounded-lg border border-border bg-surface p-6">
        <FormularioDeInstalacao acao={instalar} />
      </div>
    </main>
  );
}
