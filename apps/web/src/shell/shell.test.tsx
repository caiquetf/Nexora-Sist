import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemDeMenu } from "../lib/sessao-servidor";
import { Conta } from "./conta";
import { Navegacao } from "./navegacao";
import { AlternadorDeTema } from "./tema";

const caminhoAtual = vi.fn(() => "/");
vi.mock("next/navigation", () => ({ usePathname: () => caminhoAtual() }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const ITENS: ItemDeMenu[] = [
  { group: "Cadastros", key: "clientes", href: "/clientes", label: "Clientes", order: 10 },
  { group: "Cadastros", key: "produtos", href: "/produtos", label: "Produtos", order: 20 },
  { group: "Vendas", key: "pedidos", href: "/pedidos", label: "Pedidos", order: 30 },
];

describe("Navegacao", () => {
  beforeEach(() => caminhoAtual.mockReturnValue("/"));

  it("desenha o que o servidor mandou, agrupado", () => {
    // O componente NAO decide o que aparece: os itens ja vem filtrados por
    // licenca, ativacao e permissao. Ele so desenha.
    render(<Navegacao itens={ITENS} />);
    expect(screen.getByRole("heading", { name: "Cadastros" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Clientes" })).toHaveAttribute("href", "/clientes");
  });

  it("sem modulo ativo, explica em vez de mostrar menu vazio", () => {
    render(<Navegacao itens={[]} />);
    expect(screen.getByText(/Nenhum modulo ativo/)).toBeInTheDocument();
  });

  it("marca a pagina atual de forma que nao dependa de cor", () => {
    // Destaque so por cor nao informa quem nao a distingue.
    caminhoAtual.mockReturnValue("/produtos");
    render(<Navegacao itens={ITENS} />);
    expect(screen.getByRole("link", { name: "Produtos" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Clientes" })).not.toHaveAttribute("aria-current");
  });

  it("considera a rota filha como a mesma secao", () => {
    // `/produtos/123` continua sendo "Produtos" no menu.
    caminhoAtual.mockReturnValue("/produtos/123");
    render(<Navegacao itens={ITENS} />);
    expect(screen.getByRole("link", { name: "Produtos" })).toHaveAttribute("aria-current", "page");
  });

  it("a gaveta abre, anuncia o estado e fecha ao navegar", async () => {
    // Em 360px o menu nao pode dividir espaco com o conteudo. E fechar ao
    // navegar evita a gaveta cobrindo a pagina que a pessoa acabou de abrir.
    render(<Navegacao itens={ITENS} />);
    const abrir = screen.getByRole("button", { name: "Abrir menu" });
    expect(abrir).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(abrir);
    expect(abrir).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("link", { name: "Clientes" }));
    await waitFor(() => expect(abrir).toHaveAttribute("aria-expanded", "false"));
  });

  it("o botao que abre o menu controla o elemento certo", () => {
    render(<Navegacao itens={ITENS} />);
    const alvo = screen.getByRole("button", { name: "Abrir menu" }).getAttribute("aria-controls");
    expect(document.getElementById(alvo!)).toHaveAttribute("aria-label", "Navegacao principal");
  });
});

describe("AlternadorDeTema", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });
  afterEach(() => localStorage.clear());

  it("o rotulo diz o que VAI acontecer, e nao o estado atual", () => {
    // "Tema escuro" sozinho nao informa se liga ou desliga.
    render(<AlternadorDeTema />);
    expect(screen.getByRole("button", { name: "Usar tema escuro" })).toBeInTheDocument();
  });

  it("alterna, grava a escolha e marca o documento", async () => {
    render(<AlternadorDeTema />);
    await userEvent.click(screen.getByRole("button", { name: "Usar tema escuro" }));

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("nx-tema")).toBe("dark");
    expect(screen.getByRole("button", { name: "Usar tema claro" })).toBeInTheDocument();
  });

  it("retoma a escolha guardada", async () => {
    localStorage.setItem("nx-tema", "dark");
    render(<AlternadorDeTema />);
    expect(await screen.findByRole("button", { name: "Usar tema claro" })).toBeInTheDocument();
  });
});

describe("Conta", () => {
  const buscar = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", buscar);
    vi.stubGlobal("location", { assign: vi.fn() });
    buscar.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("mostra quem esta usando e em qual empresa", () => {
    // Num ERP e comum a mesma pessoa ter contas diferentes, e sair da errada
    // por engano custa retrabalho.
    render(<Conta email="maria@empresa.com.br" role="admin" companyName="Loja Centro" />);
    expect(screen.getByText("maria@empresa.com.br")).toBeInTheDocument();
    expect(screen.getByText(/Loja Centro/)).toBeInTheDocument();
  });

  it("sair leva para a entrada mesmo se a chamada falhar", async () => {
    // Ficar preso dentro do sistema porque o servidor nao respondeu seria o pior
    // comportamento possivel num computador compartilhado.
    buscar.mockRejectedValue(new Error("api fora"));
    render(<Conta email="a@b.com" role="viewer" companyName="Empresa" />);

    await userEvent.click(screen.getByRole("button", { name: "Sair" }));
    await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith("/entrar"));
  });
});
