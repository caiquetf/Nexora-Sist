import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ESTADO_INICIAL } from "../../lib/formulario";

/**
 * Instalacao inicial.
 *
 * A unica tela do sistema que existe antes de haver qualquer conta - e a unica
 * cuja janela se fecha para sempre. O que estes casos protegem: a janela, o
 * documento chegando so com digitos, e a tela nao ficar acessivel depois.
 */

const chamarApi = vi.fn();
const buscarApi = vi.fn();
const desviar = vi.fn((destino: string) => {
  throw new Error(`redirect:${destino}`);
});

vi.mock("../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("../../lib/api", async (original) => ({
  ...(await original<typeof import("../../lib/api")>()),
  apiFetch: (...a: unknown[]) => buscarApi(...a),
}));
vi.mock("next/navigation", () => ({ redirect: (d: string) => desviar(d) }));

const { default: InstalacaoPage } = await import("./page");
const { default: EntrarPage } = await import("../entrar/page");
const { instalar } = await import("./acoes");
const { FormularioDeInstalacao } = await import("./formulario");

beforeEach(() => {
  chamarApi.mockReset();
  buscarApi.mockReset();
  desviar.mockClear();
});
afterEach(cleanup);

const preenchido = (over: Record<string, string> = {}) => {
  const dados = new FormData();
  const campos: Record<string, string> = {
    legalName: "Comercio Exemplo LTDA",
    document: "12.345.678/0001-90",
    baseCurrency: "BRL",
    branchName: "Matriz",
    name: "Ana Souza",
    email: "  ANA@Exemplo.com.br ",
    password: "uma-frase-bem-longa",
    ...over,
  };
  for (const [k, v] of Object.entries(campos)) dados.set(k, v);
  return dados;
};

describe("a janela da instalação", () => {
  it("some assim que a instalação já aconteceu", async () => {
    buscarApi.mockResolvedValue({ ok: true, data: { pending: false } });
    // Deixa-la acessivel so convidaria alguem a tentar criar um segundo
    // proprietario - e a API responderia 403, sem explicar nada util.
    await expect(InstalacaoPage()).rejects.toThrow("redirect:/entrar");
  });

  it("continua de pe quando ainda não houve instalação", async () => {
    buscarApi.mockResolvedValue({ ok: true, data: { pending: true } });
    render(await InstalacaoPage());
    expect(screen.getByRole("button", { name: /Concluir instalação/ })).toBeTruthy();
    expect(desviar).not.toHaveBeenCalled();
  });

  it("mostra o formulario mesmo se não conseguir confirmar o estado", async () => {
    buscarApi.mockResolvedValue({
      ok: false,
      status: 0,
      error: { code: "NETWORK", message: "fora", details: [], traceId: "x" },
    });
    render(await InstalacaoPage());
    // A verificacao que vale acontece no servidor, sob trava, dentro da
    // transacao. Barrar aqui por causa de uma falha de rede impediria instalar.
    expect(screen.getByRole("button", { name: /Concluir instalação/ })).toBeTruthy();
  });

  it("a tela de entrada manda instalar quando não ha conta nenhuma", async () => {
    buscarApi.mockResolvedValue({ ok: true, data: { pending: true } });
    await expect(EntrarPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      "redirect:/instalacao",
    );
  });

  it("a tela de entrada continua quando a consulta falha", async () => {
    buscarApi.mockResolvedValue({
      ok: false,
      status: 0,
      error: { code: "NETWORK", message: "fora", details: [], traceId: "x" },
    });
    // Errar para o lado de mostrar o login e menos ruim do que mandar para a
    // instalacao quem ja instalou.
    render(await EntrarPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("heading", { name: "NEXORA" })).toBeTruthy();
  });

  it("confirma a instalação na tela de entrada", async () => {
    buscarApi.mockResolvedValue({ ok: true, data: { pending: false } });
    render(await EntrarPage({ searchParams: Promise.resolve({ instalado: "1" }) }));
    expect(screen.getByRole("status").textContent).toContain("Instalação concluída");
  });
});

describe("o que a instalação envia", () => {
  it("manda o documento só com digitos, e o e-mail normalizado", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    await expect(instalar(ESTADO_INICIAL, preenchido())).rejects.toThrow("redirect:");

    const corpo = chamarApi.mock.calls[0]?.[1] as {
      body: { company: { document: string }; owner: { email: string } };
    };
    // Guardar `12.345.678/0001-90` e `12345678000190` como valores diferentes
    // cadastraria a mesma empresa duas vezes sem o indice unico perceber.
    expect(corpo.body.company.document).toBe("12345678000190");
    expect(corpo.body.owner.email).toBe("ana@exemplo.com.br");
  });

  it("recusa senha curta nomeando o campo, sem ir até a API", async () => {
    const estado = await instalar(ESTADO_INICIAL, preenchido({ password: "curta" }));
    expect(estado.campos?.password).toContain("12 caracteres");
    expect(chamarApi).not.toHaveBeenCalled();
  });

  it("nomeia o campo do documento mesmo com o caminho aninhado", async () => {
    const estado = await instalar(ESTADO_INICIAL, preenchido({ document: "123" }));
    // O caminho do Zod e `company.document`; o formulario so conhece
    // `document`, e um erro sob a chave errada nao aparece em campo nenhum.
    expect(estado.campos?.document).toBeTruthy();
  });

  it("vai para a entrada em vez de abrir a sessao sozinho", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    // A primeira coisa que o proprietario faz e provar que a senha que acabou
    // de definir funciona - descobrir que nao funciona no dia seguinte, sem
    // nenhuma outra conta na instalacao, seria o pior comeco possivel.
    await expect(instalar(ESTADO_INICIAL, preenchido())).rejects.toThrow(
      "redirect:/entrar?instalado=1",
    );
  });

  it("leva a recusa da API ao topo do formulario", async () => {
    chamarApi.mockResolvedValue({
      ok: false,
      status: 403,
      error: {
        code: "PERMISSION_DENIED",
        message: "Esta instalação já foi configurada.",
        details: [],
        traceId: "t-1",
      },
    });
    const estado = await instalar(ESTADO_INICIAL, preenchido());
    expect(estado.ok).toBe(false);
    expect(estado.mensagem).toContain("já foi configurada");
  });
});

describe("o formulario", () => {
  it("explica o mínimo da senha ANTES de alguem digitar", () => {
    render(<FormularioDeInstalacao acao={vi.fn(async () => ESTADO_INICIAL)} />);
    const senha = screen.getByLabelText(/Senha/);
    const descrito = senha.getAttribute("aria-describedby") ?? "";
    const dica = descrito
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    // Descobrir a regra depois da recusa, com os outros oito campos
    // preenchidos, e o comeco errado.
    expect(dica).toContain("12 caracteres");
  });
});
