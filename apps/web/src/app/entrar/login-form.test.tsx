import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginForm } from "./login-form";

/**
 * Tela de entrada.
 *
 * O que estes casos guardam nao e o visual: e o contrato entre a tela e a
 * sessao. Em especial, que a tela fala com o PROPRIO Next e nunca recebe token -
 * e que ela lida com a resposta de multiplas empresas, que e o unico ponto do
 * fluxo em que a API responde 200 sem autenticar ninguem.
 */
describe("formulario de entrada", () => {
  const buscar = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", buscar);
    // `window.location.assign` nao existe no jsdom.
    vi.stubGlobal("location", { assign: vi.fn() });
    buscar.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  const responder = (status: number, corpo: unknown) =>
    buscar.mockResolvedValue({
      ok: status >= 200 && status < 300,
      status,
      json: async () => corpo,
    });

  async function preencher() {
    await userEvent.type(screen.getByLabelText(/E-mail/), "maria@empresa.com.br");
    await userEvent.type(screen.getByLabelText(/Senha/), "uma-senha-bem-longa");
  }

  it("envia para o proprio Next, e nao para a API", async () => {
    responder(200, { ok: true });
    render(<LoginForm />);
    await preencher();
    await userEvent.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => expect(buscar).toHaveBeenCalledOnce());
    const [url, opcoes] = buscar.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/session/login");
    // Nenhum cabecalho de autorizacao: quem autentica e o servidor.
    expect(JSON.stringify(opcoes.headers)).not.toMatch(/authorization/i);
  });

  it("nao guarda token em lugar nenhum do navegador", async () => {
    // A resposta de sucesso nao traz token, e a tela nao tenta guardar nada.
    // Se um dia alguem trocar isso, este caso reprova.
    responder(200, { ok: true });
    render(<LoginForm />);
    await preencher();
    await userEvent.click(screen.getByRole("button", { name: "Entrar" }));

    await waitFor(() => expect(buscar).toHaveBeenCalled());
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });

  it("mostra a mensagem da API quando a credencial esta errada", async () => {
    responder(401, {
      code: "UNAUTHENTICATED",
      message: "E-mail ou senha invalidos.",
      details: [],
      traceId: "x",
    });
    render(<LoginForm />);
    await preencher();
    await userEvent.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("E-mail ou senha invalidos.");
  });

  it("pergunta a empresa quando a conta alcanca mais de uma", async () => {
    // Unico ponto do fluxo em que a API responde 200 sem autenticar ninguem.
    responder(200, {
      companies: [
        { id: "a", name: "Loja Centro", role: "admin" },
        { id: "b", name: "Loja Norte", role: "viewer" },
      ],
    });
    render(<LoginForm />);
    await preencher();
    await userEvent.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByText("Escolha a empresa")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Loja Centro/ })).toBeInTheDocument();
  });

  it("ao escolher a empresa, reenvia COM o identificador dela", async () => {
    responder(200, { companies: [{ id: "empresa-a", name: "Loja Centro", role: "admin" }] });
    render(<LoginForm />);
    await preencher();
    await userEvent.click(screen.getByRole("button", { name: "Entrar" }));

    responder(200, { ok: true });
    await userEvent.click(await screen.findByRole("button", { name: /Loja Centro/ }));

    await waitFor(() => expect(buscar).toHaveBeenCalledTimes(2));
    const corpo = JSON.parse((buscar.mock.calls[1] as [string, RequestInit])[1].body as string);
    expect(corpo.companyId).toBe("empresa-a");
    // A senha e reenviada porque a API exige credencial completa; o que NAO
    // acontece e a tela guardar um token intermediario.
    expect(corpo.email).toBe("maria@empresa.com.br");
  });

  it("servidor fora do ar vira mensagem, e nao tela quebrada", async () => {
    buscar.mockRejectedValue(new Error("rede"));
    render(<LoginForm />);
    await preencher();
    await userEvent.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/servidor/i);
  });

  it("nao envia duas vezes enquanto o primeiro envio esta em andamento", async () => {
    // Clique duplo em conexao lenta geraria duas tentativas - e duas contam para
    // o bloqueio por forca bruta da API.
    let liberar!: () => void;
    buscar.mockReturnValue(
      new Promise((resolve) => {
        liberar = () => resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
      }),
    );
    render(<LoginForm />);
    await preencher();

    const botao = screen.getByRole("button", { name: "Entrar" });
    await userEvent.click(botao);
    await waitFor(() => expect(botao).toHaveAttribute("aria-busy", "true"));
    await userEvent.click(botao);

    expect(buscar).toHaveBeenCalledOnce();
    liberar();
  });
});
