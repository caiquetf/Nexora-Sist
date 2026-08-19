import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Entrar · NEXORA" };

export default function EntrarPage() {
  return (
    // `min-h-dvh` e nao `min-h-screen`: no celular, `vh` ignora a barra do
    // navegador e o rodape fica fora da tela ate alguem rolar.
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-surface p-6 shadow-sm">
        <div className="mb-6 flex flex-col gap-1">
          <h1 className="text-2xl">NEXORA</h1>
          <p className="text-sm text-text-muted">Entre para continuar.</p>
        </div>
        <LoginForm />
      </div>
    </main>
  );
}
