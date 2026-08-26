import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { UserSummary } from "@nexora/contracts";
import { ListaDeUsuarios } from "./lista";
import { FormularioDeUsuario } from "./formulario";
import { ESTADO_INICIAL, TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";
import { filialDeTeste } from "../../../test/tenancy";

/**
 * Tela de usuarios.
 *
 * O que estes casos protegem: o estado da consulta continuar na URL, a tela nao
 * oferecer o que a API vai recusar, e o erro do backend chegar ao campo certo.
 */

const empurrar = vi.fn();
const redirecionou = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: empurrar }),
  usePathname: () => "/usuarios",
  useSearchParams: () => new URLSearchParams("search=ana&page=2"),
  // O `redirect` de verdade lanca uma excecao de controle do Next, que aqui
  // pararia o caso antes das asserticoes. O dublê registra o destino.
  redirect: (destino: string) => redirecionou(destino),
}));

const chamarApi = vi.fn();
vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("next/link", () => ({
  default: ({ href, children, ...resto }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...resto}>
      {children}
    </a>
  ),
}));

const usuarios: readonly UserSummary[] = [
  {
    id: "u1",
    email: "ana@exemplo.com.br",
    name: "Ana Souza",
    role: "manager",
    isActive: true,
    lastLoginAt: "2026-08-18T13:05:00.000Z",
    branchIds: [],
  },
  {
    id: "u2",
    email: "bruno@exemplo.com.br",
    name: "Bruno Lima",
    role: "operator",
    isActive: false,
    lastLoginAt: null,
    branchIds: [],
  },
];

afterEach(() => {
  cleanup();
  empurrar.mockReset();
});

function lista(over: Partial<Parameters<typeof ListaDeUsuarios>[0]> = {}) {
  render(
    <ListaDeUsuarios
      usuarios={usuarios}
      total={140}
      page={2}
      pageSize={25}
      busca="ana"
      incluirInativos={false}
      podeGerenciar
      {...over}
    />,
  );
}

describe("listagem", () => {
  it("traduz o papel em vez de mostrar o valor da API", () => {
    lista();
    // "manager" na tela faz a mesma pessoa parecer ter papeis diferentes na
    // lista, no cabecalho e na auditoria.
    expect(within(screen.getByRole("table")).getByText("Gerência")).toBeTruthy();
  });

  it("diz a situação por texto, e não só por cor", () => {
    lista();
    const tabela = within(screen.getByRole("table"));
    expect(tabela.getByText("Ativo")).toBeTruthy();
    expect(tabela.getByText("Inativo")).toBeTruthy();
  });

  it("não oferece edicao a quem não gerencia usuarios", () => {
    // Esconder o botao nao protege nada - o guard da rota e quem recusa -, mas
    // oferecer o que a API vai negar e pior do que nao oferecer.
    lista({ podeGerenciar: false });
    expect(screen.queryAllByRole("link", { name: "Editar" })).toHaveLength(0);
  });

  it("oferece edicao a quem gerencia, apontando para o registro", () => {
    lista();
    const editar = screen.getAllByRole("link", { name: "Editar" })[0];
    expect(editar?.getAttribute("href")).toBe("/usuarios/u1");
  });

  it("a paginação anda pela URL, preservando a busca", () => {
    lista();
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    // O suporte pede "manda o link do que voce esta vendo"; se o estado morar no
    // componente, o link nao reproduz a tela.
    expect(empurrar).toHaveBeenCalledWith("/usuarios?search=ana&page=3");
  });

  it("a busca e um formulario GET que recomeca na primeira página", () => {
    lista();
    const formulario = screen.getByRole("searchbox", { name: /Buscar/i }).closest("form");
    expect(formulario?.getAttribute("method")).toBe("get");
    // Sem campo `page` no formulario: continuar na pagina 7 depois de buscar
    // outra coisa produz o classico "nao achei nada".
    expect(formulario?.querySelector('[name="page"]')).toBeNull();
  });
});

describe("formulario", () => {
  it("mostra o erro do backend NO campo que o causou", async () => {
    // A API e publica e e a regra dela que vale; quando ela recusa, a pessoa
    // precisa ver ONDE - faixa vermelha no topo nao diz o que corrigir.
    const acao = vi.fn(async (): Promise<EstadoDeFormulario> => ({
      ok: false,
      mensagem: "Confira os campos destacados.",
      campos: { password: "a senha precisa de pelo menos 12 caracteres" },
      traceId: TRACE_LOCAL,
    }));
    render(<FormularioDeUsuario acao={acao} filiais={[]} />);

    const senha = screen.getByLabelText(/Senha/);
    expect(senha.getAttribute("aria-invalid")).toBeNull();

    await act(async () => {
      fireEvent.submit(senha.closest("form")!);
    });

    expect(acao).toHaveBeenCalled();
    expect(senha.getAttribute("aria-invalid")).toBe("true");
    const descrito = senha.getAttribute("aria-describedby") ?? "";
    const anunciado = descrito
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(anunciado).toContain("12 caracteres");
  });

  it("não deixa trocar o e-mail de quem já existe", async () => {
    // O e-mail identifica a pessoa na INSTALACAO inteira: troca-lo aqui mudaria
    // em silencio o login dela em todas as empresas em que trabalha.
    render(
      <FormularioDeUsuario
        acao={vi.fn(async () => ESTADO_INICIAL)}
        filiais={[]}
        usuario={usuarios[0]!}
      />,
    );
    expect((screen.getByLabelText(/E-mail/) as HTMLInputElement).disabled).toBe(true);
    // E senha nao se edita por aqui: quem troca a senha e a propria pessoa.
    expect(screen.queryByLabelText(/Senha/)).toBeNull();
  });

  it("explica que nenhuma filial marcada significa todas", () => {
    render(
      <FormularioDeUsuario
        acao={vi.fn(async () => ESTADO_INICIAL)}
        filiais={[
          filialDeTeste({
            id: "f1",
            code: "001",
            name: "Matriz",
            isHeadquarters: true,
            isActive: true,
          }),
        ]}
      />,
    );
    // Sem a frase, "nenhuma marcada" parece "sem acesso a nada".
    expect(screen.getByText(/alcanca todas as filiais/i)).toBeTruthy();
  });
});

describe("depois de criar", () => {
  it("vai para a ficha de quem foi criado, e nao fica no formulario vazio", async () => {
    // Campos limpos com uma mensagem verde em cima leem como "nao salvou" para
    // quem nao esta lendo a mensagem com atencao - e o operador cadastra a
    // mesma pessoa de novo.
    const { criarUsuario } = await import("./acoes");
    chamarApi.mockResolvedValue({ ok: true, data: { id: "u-novo" } });

    const dados = new FormData();
    dados.set("email", "novo@exemplo.com.br");
    dados.set("name", "Pessoa Nova");
    dados.set("password", "uma-frase-bem-longa");
    dados.set("role", "operator");

    await criarUsuario({ ok: true }, dados);

    expect(redirecionou).toHaveBeenCalledWith("/usuarios/u-novo");
  });

  it("nao redireciona quando a API recusa", async () => {
    // Sair da tela levaria embora o que a pessoa digitou.
    const { criarUsuario } = await import("./acoes");
    redirecionou.mockClear();
    chamarApi.mockResolvedValue({
      ok: false,
      error: { code: "CONFLICT", message: "E-mail já usado", details: [], traceId: "t-1" },
    });

    const dados = new FormData();
    dados.set("email", "novo@exemplo.com.br");
    dados.set("name", "Pessoa Nova");
    dados.set("password", "uma-frase-bem-longa");
    dados.set("role", "operator");

    const estado = await criarUsuario({ ok: true }, dados);

    expect(redirecionou).not.toHaveBeenCalled();
    expect(estado.ok).toBe(false);
  });
});
