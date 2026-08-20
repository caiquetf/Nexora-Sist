import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { apiFetch } from "../../lib/api";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Entrar · NEXORA" };

export default async function EntrarPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, status] = await Promise.all([
    searchParams,
    apiFetch<{ pending: boolean }>("/bootstrap/status"),
  ]);

  // Instalacao nova nao tem conta nenhuma: pedir e-mail e senha aqui seria
  // pedir algo que nao existe. Se a consulta falhar, a tela de entrada
  // continua - errar para o lado de mostrar o login e menos ruim do que
  // mandar para a instalacao quem ja instalou.
  if (status.ok && status.data.pending) redirect("/instalacao");

  const recemInstalado = params.instalado === "1";

  return (
    // `min-h-dvh` e nao `min-h-screen`: no celular, `vh` ignora a barra do
    // navegador e o rodape fica fora da tela ate alguem rolar.
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-surface p-6 shadow-sm">
        <div className="mb-6 flex flex-col gap-1">
          <h1 className="text-2xl">NEXORA</h1>
          <p className="text-sm text-text-muted">Entre para continuar.</p>
        </div>
        {recemInstalado ? (
          <p role="status" className="mb-4 rounded-md border border-success bg-surface p-3 text-sm">
            Instalação concluída. Entre com a conta que você acabou de criar.
          </p>
        ) : null}
        <LoginForm />
      </div>
    </main>
  );
}
