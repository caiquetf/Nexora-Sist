import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemDeMenu } from "../lib/sessao-servidor";
import { Conta } from "./conta";
import { Marca } from "./marca";
import { Navegacao } from "./navegacao";
import { organizar } from "./secoes";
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

describe("Navegação", () => {
  beforeEach(() => caminhoAtual.mockReturnValue("/"));

  it("desenha o que o servidor mandou, agrupado", () => {
    // O componente NAO decide o que aparece: os itens ja vem filtrados por
    // licenca, ativacao e permissao. Ele so desenha.
    caminhoAtual.mockReturnValue("/clientes");
    render(<Navegacao itens={ITENS} />);
    expect(screen.getByRole("heading", { name: "Cadastros" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Clientes" })).toHaveAttribute("href", "/clientes");
  });

  it("na gaveta, cada seção abre e fecha, uma por vez; a da página atual já vem aberta", async () => {
    // Trinta itens empilhados no celular eram a mesma "muita coisa ao mesmo
    // tempo" da coluna antiga.
    caminhoAtual.mockReturnValue("/produtos");
    render(<Navegacao itens={ITENS} />);
    const gaveta = screen.getByRole("navigation", { name: "Navegação principal" });
    const cadastros = within(gaveta).getByRole("button", { name: "Cadastros" });
    const vendas = within(gaveta).getByRole("button", { name: "Vendas" });
    expect(cadastros).toHaveAttribute("aria-expanded", "true");
    expect(within(gaveta).getByRole("link", { name: "Produtos" })).toBeInTheDocument();
    expect(within(gaveta).queryByRole("link", { name: "Pedidos" })).toBeNull();

    await userEvent.click(vendas);
    expect(vendas).toHaveAttribute("aria-expanded", "true");
    expect(cadastros).toHaveAttribute("aria-expanded", "false");
    expect(within(gaveta).getByRole("link", { name: "Pedidos" })).toBeInTheDocument();
    expect(within(gaveta).queryByRole("link", { name: "Produtos" })).toBeNull();
    expect(document.getElementById(vendas.getAttribute("aria-controls")!)).toContainElement(
      within(gaveta).getByRole("link", { name: "Pedidos" }),
    );

    // Clicar de novo fecha: nenhuma aberta.
    await userEvent.click(vendas);
    expect(vendas).toHaveAttribute("aria-expanded", "false");
    expect(within(gaveta).queryByRole("link")).toBeNull();
  });

  it("sem módulo ativo, explica em vez de mostrar menu vazio", () => {
    render(<Navegacao itens={[]} />);
    expect(screen.getByText(/Nenhum módulo ativo/)).toBeInTheDocument();
  });

  it("marca a página atual de forma que não dependa de cor", () => {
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

  it("marca so o item mais especifico, e nao o pai junto", () => {
    // Em /estoque/quebras, "Saldo" (/estoque) acendia junto com "Quebras".
    caminhoAtual.mockReturnValue("/estoque/quebras");
    render(
      <Navegacao
        itens={[
          { group: "Estoque", key: "saldo", href: "/estoque", label: "Saldo", order: 1 },
          {
            group: "Estoque",
            key: "quebras",
            href: "/estoque/quebras",
            label: "Quebras",
            order: 2,
          },
        ]}
      />,
    );
    expect(screen.getByRole("link", { name: "Quebras" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Saldo" })).not.toHaveAttribute("aria-current");
  });

  it("a gaveta abre, anuncia o estado e fecha ao navegar", async () => {
    // Em 360px o menu nao pode dividir espaco com o conteudo. E fechar ao
    // navegar evita a gaveta cobrindo a pagina que a pessoa acabou de abrir.
    render(<Navegacao itens={ITENS} />);
    const abrir = screen.getByRole("button", { name: "Abrir menu" });
    expect(abrir).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(abrir);
    expect(abrir).toHaveAttribute("aria-expanded", "true");

    const gaveta = screen.getByRole("navigation", { name: "Navegação principal" });
    await userEvent.click(within(gaveta).getByRole("button", { name: "Cadastros" }));
    await userEvent.click(within(gaveta).getByRole("link", { name: "Clientes" }));
    await waitFor(() => expect(abrir).toHaveAttribute("aria-expanded", "false"));
  });

  it("o botao que abre o menu controla o elemento certo", () => {
    render(<Navegacao itens={ITENS} />);
    const alvo = screen.getByRole("button", { name: "Abrir menu" }).getAttribute("aria-controls");
    expect(document.getElementById(alvo!)).toHaveAttribute("aria-label", "Navegação principal");
  });
});

describe("a barra de menus", () => {
  beforeEach(() => caminhoAtual.mockReturnValue("/"));

  const LOJA: ItemDeMenu[] = [
    { group: "PDV", key: "pdv", href: "/pdv", label: "Frente de caixa", order: 1 },
    { group: "Registro", key: "produtos", href: "/produtos", label: "Produtos", order: 2 },
    { group: "Registro", key: "parceiros", href: "/parceiros", label: "Clientes", order: 3 },
    { group: "Estoque", key: "saldo", href: "/estoque", label: "Saldo", order: 4 },
  ];

  it("o caixa fica fora dos menus, a um clique; o resto esconde ate pedir", async () => {
    render(<Navegacao itens={LOJA} />);
    const barra = screen.getByRole("navigation", { name: "Menu" });
    expect(within(barra).getByRole("link", { name: "Caixa" })).toHaveAttribute("href", "/pdv");
    // Fechado, o menu nao desenha os links: e o "muita coisa ao mesmo tempo"
    // que a loja pediu para tirar da frente.
    expect(within(barra).queryByRole("link", { name: "Produtos" })).toBeNull();

    const cadastros = within(barra).getByRole("button", { name: "Cadastros" });
    await userEvent.click(cadastros);
    expect(cadastros).toHaveAttribute("aria-expanded", "true");
    expect(within(barra).getByRole("link", { name: "Produtos" })).toBeInTheDocument();
  });

  it("um menu por vez; Esc fecha e devolve o foco ao botao", async () => {
    render(<Navegacao itens={LOJA} />);
    const barra = screen.getByRole("navigation", { name: "Menu" });
    await userEvent.click(within(barra).getByRole("button", { name: "Cadastros" }));
    await userEvent.click(within(barra).getByRole("button", { name: "Estoque" }));
    expect(within(barra).queryByRole("link", { name: "Produtos" })).toBeNull();
    expect(within(barra).getByRole("link", { name: "Saldo" })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(within(barra).queryByRole("link", { name: "Saldo" })).toBeNull();
    expect(within(barra).getByRole("button", { name: "Estoque" })).toHaveFocus();
  });

  it("clicar fora fecha o menu aberto", async () => {
    render(<Navegacao itens={LOJA} />);
    const barra = screen.getByRole("navigation", { name: "Menu" });
    await userEvent.click(within(barra).getByRole("button", { name: "Cadastros" }));
    await userEvent.click(document.body);
    expect(within(barra).queryByRole("link", { name: "Produtos" })).toBeNull();
  });

  it("o menu da pagina atual fica marcado mesmo fechado", () => {
    caminhoAtual.mockReturnValue("/produtos/123");
    render(<Navegacao itens={LOJA} />);
    const barra = screen.getByRole("navigation", { name: "Menu" });
    expect(within(barra).getByRole("button", { name: "Cadastros" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });
});

describe("organizar", () => {
  it("agrupa pelo trabalho da loja, e nao pelo modulo que fez a tela", () => {
    const { caixa, secoes } = organizar([
      { group: "Financeiro", key: "c", href: "/pdv/caixas", label: "Caixas", order: 1 },
      { group: "PDV", key: "p", href: "/pdv", label: "Frente de caixa", order: 2 },
      { group: "Registro", key: "pr", href: "/produtos", label: "Produtos", order: 3 },
    ]);
    expect(caixa?.href).toBe("/pdv");
    expect(secoes.map((s) => s.titulo)).toEqual(["Cadastros", "Financeiro"]);
  });

  it("tela que a tabela nao conhece aparece, no grupo do manifesto", () => {
    // Esconder uma tela por ela ser nova faria o modulo recem-ligado sumir.
    const { secoes } = organizar([
      { group: "Relatórios", key: "r", href: "/relatorios", label: "Vendas do mês", order: 1 },
    ]);
    expect(secoes).toEqual([
      expect.objectContaining({
        titulo: "Relatórios",
        itens: [expect.objectContaining({ href: "/relatorios" })],
      }),
    ]);
  });

  it("grupo com o nome de uma secao conhecida entra nela, e nao vira outro menu igual", () => {
    const { secoes } = organizar(ITENS);
    expect(secoes.filter((s) => s.titulo === "Cadastros")).toHaveLength(1);
    expect(secoes.find((s) => s.titulo === "Cadastros")!.itens.map((i) => i.label)).toEqual([
      "Produtos",
      "Clientes",
    ]);
  });
});

describe("AlternadorDeTema", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });
  afterEach(() => localStorage.clear());

  it("o rotulo diz o que VAI acontecer, e não o estado atual", () => {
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

describe("Conta traduzida", () => {
  it("mostra o papel em portugues, e nao o valor da API", () => {
    render(<Conta email="ana@exemplo.com.br" role="manager" companyName="Exemplo" />);
    // Na listagem o papel aparece como "Gerência"; aqui aparecia como
    // "manager" - a mesma pessoa com dois papeis diferentes na mesma tela.
    expect(screen.getByText(/Gerência/)).toBeTruthy();
    expect(screen.queryByText(/manager/)).toBeNull();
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

describe("Marca", () => {
  it("cada instância tem o seu próprio gradiente", () => {
    // A navegacao desenha a marca duas vezes - barra de celular e gaveta. Com
    // um id fixo, o `url(#...)` do desktop resolvia no gradiente da barra de
    // celular, que esta em `display:none`: o traco do `N` sumia e sobravam os
    // dois pontos. Cada svg tem de referenciar o gradiente que ele mesmo
    // declara.
    const { container } = render(
      <>
        <Marca />
        <Marca />
      </>,
    );

    const svgs = [...container.querySelectorAll("svg")];
    expect(svgs).toHaveLength(2);

    const ids = svgs.map((svg) => {
      const gradiente = svg.querySelector("linearGradient");
      const traco = svg.querySelector("path");
      expect(gradiente?.id).toBeTruthy();
      expect(traco?.getAttribute("stroke")).toBe(`url(#${gradiente?.id ?? ""})`);
      return gradiente?.id ?? "";
    });

    expect(new Set(ids).size).toBe(2);
  });
});
