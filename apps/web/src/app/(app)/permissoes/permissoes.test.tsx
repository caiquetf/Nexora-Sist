import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PermissionMatrix } from "@nexora/contracts";
import type { Sessao } from "../../../lib/sessao-servidor";
import { ESTADO_INICIAL } from "../../../lib/formulario";

/**
 * Matriz de permissoes.
 *
 * A tela mais delicada das quatro: ela grava a politica de acesso da empresa
 * inteira, por uma rota que SUBSTITUI a matriz. O que estes casos protegem e
 * exatamente isso - o que a tela envia, o que ela nao envia, e o que ela nao
 * deixa a pessoa tentar.
 */

const chamarApi = vi.fn();
const sessaoAtual = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("../../../lib/sessao-servidor", () => ({
  exigirSessao: () => sessaoAtual(),
  pode: (sessao: Sessao, chave: string) => sessao.permissions.includes(chave),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { default: PermissoesPage } = await import("./page");
const { MatrizDePermissoes } = await import("./matriz");
const { gravarMatriz } = await import("./acoes");

const matriz: PermissionMatrix = {
  roles: ["viewer", "operator", "manager", "admin", "owner"],
  entries: [
    {
      key: "core.user.view",
      label: "Ver usuários",
      roles: ["manager", "admin", "owner"],
      defaultRoles: ["manager", "admin", "owner"],
      floorRole: "operator",
      grantable: true,
      customized: false,
    },
    {
      key: "core.permission.manage",
      label: "Alterar permissões",
      roles: ["owner"],
      defaultRoles: ["owner"],
      floorRole: "owner",
      grantable: false,
      customized: false,
    },
  ],
};

const sessao = (permissions: readonly string[]): Sessao => ({
  userId: "u1",
  email: "ana@exemplo.com.br",
  companyId: "c1",
  branchId: null,
  role: "owner",
  branches: [],
  permissions,
});

beforeEach(() => {
  chamarApi.mockReset();
  sessaoAtual.mockReset();
});
afterEach(cleanup);

const desenhar = (somenteLeitura = false) =>
  render(
    <MatrizDePermissoes
      matriz={matriz}
      acao={vi.fn(async () => ESTADO_INICIAL)}
      somenteLeitura={somenteLeitura}
    />,
  );

/** Caixas de um papel, pelo rotulo que o `label` carrega. */
const caixas = (nome: RegExp) => screen.getAllByRole("checkbox", { name: nome });

describe("desenho da matriz", () => {
  it("cada caixa aparece UMA vez no documento", () => {
    desenhar();
    // Duas arvores - tabela e cartoes - enviariam as duas, e desmarcar no
    // celular deixaria a copia da tabela marcada.
    const todas = screen.getAllByRole("checkbox");
    const nomes = todas.map((c) => `${c.getAttribute("name")}=${(c as HTMLInputElement).value}`);
    expect(new Set(nomes).size).toBe(nomes.length);
    expect(nomes).toHaveLength(matriz.entries.length * matriz.roles.length);
  });

  it("permissão fixa aparece, marcada como fixa, e não se edita", () => {
    desenhar();
    // Escondida, a lista pareceria incompleta; editavel, um owner poderia
    // revogar de si mesmo a capacidade de corrigir qualquer concessao.
    expect(screen.getByText("Fixa")).toBeTruthy();
    const daFixa = screen
      .getAllByRole("checkbox")
      .filter((c) => c.getAttribute("name") === "papeis:core.permission.manage");
    expect(daFixa).toHaveLength(matriz.roles.length);
    expect(daFixa.every((c) => (c as HTMLInputElement).disabled)).toBe(true);
  });

  it("papel abaixo do piso fica desabilitado, com o motivo audivel", () => {
    desenhar();
    // A API RECUSA concessao abaixo do piso em vez de eleva-la em silencio.
    const [doViewer] = caixas(/^Consulta/);
    expect((doViewer as HTMLInputElement).disabled).toBe(true);
    expect(doViewer?.closest("label")?.textContent).toContain("abaixo do piso");
  });

  it("somente leitura não oferece o botao de salvar nem caixa editavel", () => {
    desenhar(true);
    expect(screen.queryByRole("button", { name: /Salvar/ })).toBeNull();
    expect(screen.getAllByRole("checkbox").every((c) => (c as HTMLInputElement).disabled)).toBe(
      true,
    );
  });
});

describe("o que a tela envia", () => {
  const dadosDe = (form: HTMLFormElement) => new FormData(form);

  it("não envia nada quando a matriz esta igual ao padrão", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const { container } = desenhar();
    const estado = await gravarMatriz(ESTADO_INICIAL, dadosDe(container.querySelector("form")!));

    const corpo = chamarApi.mock.calls[0]?.[1] as { body: { grants: Record<string, string[]> } };
    // Enviar tambem o que e igual ao padrao marcaria a empresa inteira como
    // personalizada e congelaria os padroes: uma versao futura que mudasse o
    // padrao de uma permissao nao chegaria a esta instalacao.
    expect(corpo.body.grants).toEqual({});
    expect(estado.ok).toBe(true);
  });

  it("envia a chave alterada, e só ela", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const { container } = desenhar();
    const [doOperador] = caixas(/^Operação/);
    fireEvent.click(doOperador!);

    await gravarMatriz(ESTADO_INICIAL, dadosDe(container.querySelector("form")!));

    const corpo = chamarApi.mock.calls[0]?.[1] as { body: { grants: Record<string, string[]> } };
    expect(Object.keys(corpo.body.grants)).toEqual(["core.user.view"]);
    // Ordem do catalogo, e nao a de chegada do formulario: a matriz gravada
    // fica legivel no banco e a comparacao com o padrao fica estavel.
    expect(corpo.body.grants["core.user.view"]).toEqual(["operator", "manager", "admin", "owner"]);
  });

  it("envia a chave esvaziada, em vez de omiti-la", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const { container } = desenhar();
    for (const papel of [/^Gerência/, /^Administração/, /^Proprietário/]) {
      const marcada = caixas(papel).find((c) => c.getAttribute("name") === "papeis:core.user.view");
      fireEvent.click(marcada!);
    }

    await gravarMatriz(ESTADO_INICIAL, dadosDe(container.querySelector("form")!));

    const corpo = chamarApi.mock.calls[0]?.[1] as { body: { grants: Record<string, string[]> } };
    // Omitir a chave significaria "volta ao padrao" - o contrario de "ninguem
    // tem esta permissao", que e o que a pessoa acabou de pedir.
    expect(corpo.body.grants["core.user.view"]).toEqual([]);
  });

  it("nunca envia permissão fixa", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const { container } = desenhar();
    await gravarMatriz(ESTADO_INICIAL, dadosDe(container.querySelector("form")!));

    const corpo = chamarApi.mock.calls[0]?.[1] as { body: { grants: Record<string, string[]> } };
    expect(corpo.body.grants).not.toHaveProperty("core.permission.manage");
  });

  it("leva a recusa da API ao topo do formulario", async () => {
    chamarApi.mockResolvedValue({
      ok: false,
      status: 403,
      error: {
        code: "LICENSE_STATE",
        message: "A licença não permite configurar neste estado.",
        details: [],
        traceId: "t-77",
      },
    });
    const acao = vi.fn(gravarMatriz);
    render(<MatrizDePermissoes matriz={matriz} acao={acao} somenteLeitura={false} />);

    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: /Salvar/ }).closest("form")!);
    });

    expect(screen.getByRole("alert").textContent).toContain("não permite configurar");
    expect(screen.getByRole("alert").textContent).toContain("t-77");
  });
});

describe("página", () => {
  it("quem le mas não gerencia recebe a matriz em somente leitura", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.permission.view"]));
    chamarApi.mockResolvedValue({ ok: true, data: matriz });

    render(await PermissoesPage());
    // Entender por que uma tela responde 403 e trabalho de administrador;
    // mudar a politica da empresa e do proprietario.
    expect(screen.getByText(/Somente leitura/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Salvar/ })).toBeNull();
  });

  it("quem gerencia recebe a matriz editavel", async () => {
    sessaoAtual.mockResolvedValue(sessao(["core.permission.view", "core.permission.manage"]));
    chamarApi.mockResolvedValue({ ok: true, data: matriz });

    render(await PermissoesPage());
    expect(screen.getByRole("button", { name: /Salvar/ })).toBeTruthy();
  });

  it("explica a recusa em vez de mostrar tela quebrada", async () => {
    sessaoAtual.mockResolvedValue(sessao([]));
    chamarApi.mockResolvedValue({
      ok: false,
      status: 403,
      error: { code: "PERMISSION_DENIED", message: "negado", details: [], traceId: "t-5" },
    });

    render(await PermissoesPage());
    expect(screen.getByText(/não tem permissão/i)).toBeTruthy();
  });
});
