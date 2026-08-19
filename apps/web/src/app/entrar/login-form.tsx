"use client";

import { useState, type FormEvent } from "react";
import { Button, Field } from "../../ui";

/**
 * Formulario de entrada.
 *
 * Fala com `/session/login` do proprio Next, e nao com a API. A resposta nunca
 * traz token: quem os guarda e o servidor, em cookie `httpOnly`. Nao ha nada
 * neste componente que um XSS pudesse roubar, porque nao ha nada aqui.
 */

interface Empresa {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

export function LoginForm() {
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [empresas, setEmpresas] = useState<readonly Empresa[] | null>(null);
  const [credenciais, setCredenciais] = useState({ email: "", password: "" });

  async function entrar(companyId?: string): Promise<void> {
    setEnviando(true);
    setErro(null);
    try {
      const resposta = await fetch("/session/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...credenciais, ...(companyId ? { companyId } : {}) }),
      });
      const corpo: unknown = await resposta.json().catch(() => null);

      if (!resposta.ok) {
        const mensagem =
          corpo && typeof corpo === "object" && "message" in corpo
            ? String((corpo as { message: unknown }).message)
            : "Nao foi possivel entrar.";
        setErro(mensagem);
        return;
      }

      // Mais de uma empresa: a API nao emitiu token e devolveu as opcoes.
      if (corpo && typeof corpo === "object" && "companies" in corpo) {
        setEmpresas((corpo as { companies: Empresa[] }).companies);
        return;
      }

      // Recarrega pelo servidor: e ele quem le o cookie e monta a aplicacao.
      window.location.assign("/");
    } catch {
      setErro("Nao foi possivel falar com o servidor.");
    } finally {
      setEnviando(false);
    }
  }

  function enviar(evento: FormEvent): void {
    evento.preventDefault();
    void entrar();
  }

  if (empresas) {
    return (
      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">Escolha a empresa</h2>
        <p className="text-sm text-text-muted">
          Sua conta tem acesso a mais de uma empresa desta instalacao.
        </p>
        <ul className="flex flex-col gap-2">
          {empresas.map((empresa) => (
            <li key={empresa.id}>
              <Button
                variant="secondary"
                className="w-full justify-between"
                busy={enviando}
                onClick={() => void entrar(empresa.id)}
              >
                <span>{empresa.name}</span>
                <span className="text-sm text-text-muted">{empresa.role}</span>
              </Button>
            </li>
          ))}
        </ul>
        {erro ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {erro}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-4" noValidate>
      <Field
        label="E-mail"
        type="email"
        name="email"
        autoComplete="username"
        required
        value={credenciais.email}
        onChange={(e) => setCredenciais((c) => ({ ...c, email: e.target.value }))}
      />
      <Field
        label="Senha"
        type="password"
        name="password"
        autoComplete="current-password"
        required
        value={credenciais.password}
        onChange={(e) => setCredenciais((c) => ({ ...c, password: e.target.value }))}
      />

      {erro ? (
        // `role="alert"`: o erro aparece depois de uma acao e precisa ser
        // anunciado quando aparece, nao quando alguem navegar ate ele.
        <p role="alert" className="text-sm font-medium text-danger">
          {erro}
        </p>
      ) : null}

      <Button type="submit" busy={enviando}>
        Entrar
      </Button>
    </form>
  );
}
