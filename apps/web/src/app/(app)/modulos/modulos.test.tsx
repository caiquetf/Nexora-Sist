import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * Tela de modulos.
 *
 * Ela e o que transforma o sistema de modulos em RECURSO DO PRODUTO. Sem ela, o
 * modulo estaria no artefato, licenciado, e ainda assim inalcancavel - a
 * ativacao so aconteceria por chamada direta a API, que e tarefa de
 * consultoria, nao funcionalidade.
 */

const chamarApi = vi.fn();
const revalidatePath = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import type { EstadoDeModulo } from "./lista";

const { ListaDeModulos } = await import("./lista");
const { ativarModulo, desativarModulo } = await import("./acoes");

const MODULOS: EstadoDeModulo[] = [
  {
    moduleId: "core",
    name: "Núcleo",
    version: "0.1.0",
    state: "active",
    licensable: false,
    licensed: true,
    dependsOn: [],
    activatedAt: null,
  },
  {
    moduleId: "registry",
    name: "Cadastros",
    version: "0.1.0",
    state: "available",
    licensable: true,
    licensed: true,
    dependsOn: [],
    activatedAt: null,
  },
];

const nada = vi.fn(async () => ({ ok: true as const, mensagem: "" }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("desenho da lista", () => {
  it("o núcleo não oferece botão de ligar nem de desligar", () => {
    // Sem ele nao ha sistema. Um botao desabilitado seria oferecer algo que
    // nunca vai funcionar - pior do que nao oferecer.
    render(<ListaDeModulos modulos={MODULOS} podeGerenciar ativar={nada} desativar={nada} />);
    expect(screen.getByText("Sempre ativo")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("quem não gerencia vê o estado e não vê botão", () => {
    // O menu e a tela nao protegem nada - cada rota tem o proprio guard -, mas
    // nao podem oferecer o que a API vai recusar.
    render(
      <ListaDeModulos modulos={MODULOS} podeGerenciar={false} ativar={nada} desativar={nada} />,
    );
    expect(screen.getByText("Cadastros")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ativar" })).not.toBeInTheDocument();
  });

  it("disponível e desligado não são a mesma coisa", () => {
    // Disponivel e o modulo que chegou numa atualizacao e nunca foi ligado por
    // ninguem; desligado e o que o cliente desligou. Mostrar os dois como
    // "inativo" faria parecer que alguem desligou algo que nunca esteve ligado.
    render(
      <ListaDeModulos
        modulos={[MODULOS[1]!, { ...MODULOS[1]!, moduleId: "x", state: "inactive" }]}
        podeGerenciar
        ativar={nada}
        desativar={nada}
      />,
    );
    expect(screen.getByText("Disponível")).toBeInTheDocument();
    expect(screen.getByText("Desligado")).toBeInTheDocument();
  });

  it("módulo fora da licença aparece, e sem botão", () => {
    // Aparecer e o ponto: o administrador precisa saber que o modulo existe e
    // que falta contrata-lo. Some-lo faria a pergunta "cade o estoque?" virar
    // um chamado de suporte.
    render(
      <ListaDeModulos
        modulos={[{ ...MODULOS[1]!, licensed: false }]}
        podeGerenciar
        ativar={nada}
        desativar={nada}
      />,
    );
    expect(screen.getByText("Fora da licença")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ativar" })).not.toBeInTheDocument();
  });

  it("diz que desativar não apaga dado", () => {
    // E a primeira pergunta de quem vai clicar em "Desativar", e a resposta
    // errada custa um chamado - ou faz o administrador nao clicar nunca.
    render(<ListaDeModulos modulos={MODULOS} podeGerenciar ativar={nada} desativar={nada} />);
    expect(screen.getByText(/não apaga nada/i)).toBeInTheDocument();
  });
});

describe("ativar e desativar", () => {
  it("ativar chama a rota do módulo e revalida o layout", async () => {
    // O menu inteiro muda quando um modulo entra: sem revalidar o LAYOUT, a
    // pessoa ativa e nao ve nada acontecer.
    chamarApi.mockResolvedValue({ ok: true, data: undefined });
    const dados = new FormData();
    dados.set("moduleId", "registry");

    const estado = await ativarModulo({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith("/modules/registry/activate", { method: "POST" });
    expect(estado.ok).toBe(true);
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("desativar leva o motivo quando ele existe", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: undefined });
    const dados = new FormData();
    dados.set("moduleId", "registry");
    dados.set("reason", "a loja parou de usar");

    await desativarModulo({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith("/modules/registry/deactivate", {
      method: "POST",
      body: { reason: "a loja parou de usar" },
    });
  });

  it("o id do módulo vai codificado na URL", async () => {
    // Ele vem de um campo do formulario. Concatenar sem codificar deixaria uma
    // barra ou um `..` mudarem a rota chamada.
    chamarApi.mockResolvedValue({ ok: true, data: undefined });
    const dados = new FormData();
    dados.set("moduleId", "../licenca/apply");

    await ativarModulo({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith("/modules/..%2Flicenca%2Fapply/activate", {
      method: "POST",
    });
  });

  it("a mensagem na tela é a da ÚLTIMA ação, e não a da anterior", async () => {
    // Cada acao tem o seu `useActionState`, e cada um guarda a ultima resposta
    // para sempre. Escolhendo por ordem fixa - "mostra a de desativar, senao a
    // de ativar" -, quem desativou um modulo e depois ativou outro continuava
    // lendo "Módulo desativado.": a tela dizia o contrario do que a pessoa
    // acabara de fazer, no momento em que ela conferia se deu certo.
    const ativar = vi.fn(async () => ({ ok: true as const, mensagem: "Módulo ativado." }));
    const desativar = vi.fn(async () => ({ ok: true as const, mensagem: "Módulo desativado." }));

    render(
      <ListaDeModulos
        modulos={[
          { ...MODULOS[1]!, moduleId: "sales", name: "Vendas", state: "active" },
          MODULOS[1]!,
        ]}
        podeGerenciar
        ativar={ativar}
        desativar={desativar}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Desativar$/ }));
    });
    expect(screen.getByRole("status")).toHaveTextContent("Módulo desativado.");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Ativar$/ }));
    });
    expect(screen.getByRole("status")).toHaveTextContent("Módulo ativado.");
  });

  it("a recusa da API vira mensagem na tela, com a referência", async () => {
    chamarApi.mockResolvedValue({
      ok: false,
      error: {
        code: "MODULE_NOT_LICENSED",
        message: "O módulo não está contratado nesta licença.",
        details: [],
        traceId: "abc-123",
      },
    });

    render(
      <ListaDeModulos modulos={MODULOS} podeGerenciar ativar={ativarModulo} desativar={nada} />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Ativar" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("não está contratado");
    expect(screen.getByRole("alert")).toHaveTextContent("abc-123");
  });
});
