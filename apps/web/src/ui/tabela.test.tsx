import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Tabela, type Coluna } from "./tabela";

/**
 * Tabela de listagem.
 *
 * Cada caso aqui corresponde a uma das decisoes documentadas no componente: sao
 * defeitos classicos de listagem em ERP, e o que os impede de voltar e o teste,
 * nao o comentario.
 */

interface Linha {
  readonly id: string;
  readonly nome: string;
  readonly saldo: string;
}

const linhas: readonly Linha[] = [
  { id: "1", nome: "Ana", saldo: "1200.50" },
  { id: "2", nome: "Bruno", saldo: "80.00" },
];

const colunas: readonly Coluna<Linha>[] = [
  { key: "nome", header: "Nome", celula: (l) => l.nome, ordenavel: true },
  { key: "saldo", header: "Saldo", celula: (l) => l.saldo, numerico: true },
];

/** A tabela do computador e os cartoes do celular coexistem no DOM. */
const naTabela = () => screen.getByRole("table");

describe("ordenacao", () => {
  it("não oferece ordenacao quando o servidor não a suporta", () => {
    // Sem `aoOrdenar` nao ha para quem mandar ordenar. Deixar o cabecalho
    // clicavel aqui ordenaria apenas a pagina visivel - a tabela pareceria
    // ordenada e nao estaria.
    render(<Tabela titulo="Usuários" colunas={colunas} linhas={linhas} chave={(l) => l.id} />);
    expect(within(naTabela()).queryByRole("button", { name: /Nome/ })).toBeNull();
  });

  it("só a coluna declarada ordenavel vira botao", () => {
    render(
      <Tabela
        titulo="Usuários"
        colunas={colunas}
        linhas={linhas}
        chave={(l) => l.id}
        aoOrdenar={vi.fn()}
      />,
    );
    const cabecalho = naTabela();
    expect(within(cabecalho).getByRole("button", { name: /Nome/ })).toBeTruthy();
    expect(within(cabecalho).queryByRole("button", { name: /Saldo/ })).toBeNull();
  });

  it("alterna a direcao e manda o pedido ao servidor", () => {
    const aoOrdenar = vi.fn();
    const { rerender } = render(
      <Tabela
        titulo="Usuários"
        colunas={colunas}
        linhas={linhas}
        chave={(l) => l.id}
        aoOrdenar={aoOrdenar}
      />,
    );
    fireEvent.click(within(naTabela()).getByRole("button", { name: /Nome/ }));
    expect(aoOrdenar).toHaveBeenCalledWith({ campo: "nome", direcao: "asc" });

    rerender(
      <Tabela
        titulo="Usuários"
        colunas={colunas}
        linhas={linhas}
        chave={(l) => l.id}
        ordenacao={{ campo: "nome", direcao: "asc" }}
        aoOrdenar={aoOrdenar}
      />,
    );
    expect(
      within(naTabela()).getByRole("columnheader", { name: /Nome/ }).getAttribute("aria-sort"),
    ).toBe("ascending");
    fireEvent.click(within(naTabela()).getByRole("button", { name: /Nome/ }));
    expect(aoOrdenar).toHaveBeenLastCalledWith({ campo: "nome", direcao: "desc" });
  });
});

describe("seleção", () => {
  const comSelecao = (selecionadas: readonly string[], aoSelecionar = vi.fn()) => {
    render(
      <Tabela
        titulo="Usuários"
        colunas={colunas}
        linhas={linhas}
        chave={(l) => l.id}
        selecionadas={selecionadas}
        aoSelecionar={aoSelecionar}
      />,
    );
    return aoSelecionar;
  };

  it("diz que selecionar tudo alcanca apenas esta página", () => {
    comSelecao([]);
    // Acreditar que selecionou os 4.000 do filtro e agir sobre 25 - ou o
    // contrario - e o pior desfecho de uma acao em lote. O alcance precisa estar
    // no nome acessivel, e nao so no desenho.
    expect(
      screen.getAllByRole("checkbox", { name: /Selecionar todos os registros desta página/i }),
    ).toHaveLength(1);
  });

  it("marcar a página preserva o que já estava marcado em outra página", () => {
    const aoSelecionar = comSelecao(["99"]);
    fireEvent.click(screen.getAllByRole("checkbox", { name: /Selecionar todos/ })[0]!);
    expect(new Set(aoSelecionar.mock.calls[0]?.[0] as string[])).toEqual(new Set(["99", "1", "2"]));
  });

  it("desmarcar a página não desfaz seleção que a pessoa não esta vendo", () => {
    const aoSelecionar = comSelecao(["1", "2", "99"]);
    fireEvent.click(screen.getAllByRole("checkbox", { name: /Selecionar todos/ })[0]!);
    expect(aoSelecionar.mock.calls[0]?.[0]).toEqual(["99"]);
  });

  it("não mostra coluna de marcacao quando a tela não trata seleção", () => {
    render(<Tabela titulo="Usuários" colunas={colunas} linhas={linhas} chave={(l) => l.id} />);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });
});

describe("estados", () => {
  it("separa vazio por filtro de vazio por cadastro", () => {
    const { rerender } = render(
      <Tabela titulo="Usuários" colunas={colunas} linhas={[]} chave={(l: Linha) => l.id} />,
    );
    expect(screen.getByText(/Nenhum registro cadastrado/i)).toBeTruthy();

    rerender(
      <Tabela
        titulo="Usuários"
        colunas={colunas}
        linhas={[]}
        chave={(l: Linha) => l.id}
        filtrada
      />,
    );
    // Pedir para criar o primeiro registro quando ja existem 300 escondidos por
    // um filtro faz a pessoa procurar o que nao existe.
    expect(screen.getByText(/corresponde ao filtro/i)).toBeTruthy();
  });

  it("mantem as linhas na tela enquanto carrega, e anuncia a espera", () => {
    render(
      <Tabela titulo="Usuários" colunas={colunas} linhas={linhas} chave={(l) => l.id} ocupado />,
    );
    expect(naTabela().getAttribute("aria-busy")).toBe("true");
    expect(within(naTabela()).getByText("Ana")).toBeTruthy();
  });

  it("descreve a tabela para quem usa leitor de tela", () => {
    render(
      <Tabela titulo="Usuários da empresa" colunas={colunas} linhas={linhas} chave={(l) => l.id} />,
    );
    expect(naTabela().querySelector("caption")?.textContent).toBe("Usuários da empresa");
  });

  it("leva o rotulo de cada coluna para dentro da celula, para o celular", () => {
    // Em 360px nao ha cabecalho de coluna para explicar o numero solto, entao o
    // rotulo viaja ao lado do valor.
    render(<Tabela titulo="Usuários" colunas={colunas} linhas={linhas} chave={(l) => l.id} />);
    const celula = screen.getByText("1200.50").closest("td");
    expect(celula).not.toBeNull();
    expect(within(celula!).getByText("Saldo", { ignore: false })).toBeInTheDocument();
  });

  it("e esse rotulo NAO fica escondido do leitor de tela", () => {
    // No celular o `thead` esta com `display:none`, e `display:none` tira o
    // elemento da arvore de acessibilidade: nao sobra cabecalho de coluna
    // nenhum. Com o rotulo do cartao tambem escondido - era `aria-hidden` -,
    // quem usa leitor de tela ouvia "1200,50" sem saber de que campo. Quem
    // esconde o rotulo no computador e o `md:hidden`, que e CSS e nao ARIA.
    render(<Tabela titulo="Usuários" colunas={colunas} linhas={linhas} chave={(l) => l.id} />);
    const celula = screen.getByText("1200.50").closest("td")!;
    const rotulo = within(celula).getByText("Saldo", { ignore: false });
    expect(rotulo).not.toHaveAttribute("aria-hidden");
    expect(rotulo.closest("[aria-hidden='true']")).toBeNull();
  });

  it("desenha UMA arvore: cada linha aparece uma vez so", () => {
    // A primeira versao desenhava duas - tabela e cartoes -, cada uma escondida
    // por CSS na largura da outra. Ler funcionava; todo o resto ficava
    // duplicado: dois formularios por linha, duas caixas de marcacao com o
    // mesmo nome acessivel, e o dobro de DOM numa tela de 50 linhas.
    render(
      <Tabela
        titulo="Usuários"
        colunas={colunas}
        linhas={linhas}
        chave={(l) => l.id}
        acoes={(l) => <button type="button">Editar {l.nome}</button>}
      />,
    );
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Editar Ana" })).toHaveLength(1);
    // Cabecalho + uma linha por registro, e nada alem disso.
    expect(screen.getAllByRole("row")).toHaveLength(linhas.length + 1);
  });

  it("continua sendo uma tabela para o leitor de tela mesmo reflowada", () => {
    // Trocar o `display` de um elemento de tabela faz o navegador DESCARTAR a
    // semantica implicita. Sem papel explicito, a lista deixaria de ser
    // anunciada como tabela justamente no celular - onde o rotulo de coluna
    // sumiu do cabecalho.
    render(<Tabela titulo="Usuários" colunas={colunas} linhas={linhas} chave={(l) => l.id} />);
    const tabela = screen.getByRole("table");
    expect(tabela).toHaveAttribute("role", "table");
    expect(within(tabela).getAllByRole("columnheader").length).toBe(colunas.length);
    expect(within(tabela).getAllByRole("cell").length).toBe(colunas.length * linhas.length);
  });
});

describe("paginação", () => {
  const paginada = (page: number, aoMudarPagina = vi.fn()) => {
    render(
      <Tabela
        titulo="Usuários"
        colunas={colunas}
        linhas={linhas}
        chave={(l) => l.id}
        paginacao={{ page, pageSize: 25, total: 312, aoMudarPagina }}
      />,
    );
    return aoMudarPagina;
  };

  it("mostra o intervalo, e não apenas o número da página", () => {
    paginada(2);
    const navegacao = screen.getByRole("navigation", { name: /Paginação/i });
    expect(navegacao.textContent).toContain("26-50");
    expect(navegacao.textContent).toContain("312");
  });

  it("não deixa passar do comeco", () => {
    paginada(1);
    expect(screen.getByRole("button", { name: "Anterior" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Próxima" }).hasAttribute("disabled")).toBe(false);
  });

  it("alcanca a última página incompleta", () => {
    // 312 registros de 25 em 25 terminam na pagina 13, e nao na 12. Truncar a
    // divisao em vez de arredondar para cima desabilita o avanco na 12 e deixa
    // os 12 ultimos registros inalcancaveis pela navegacao.
    paginada(12);
    expect(screen.getByRole("button", { name: "Próxima" }).hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("navigation", { name: /Paginação/i }).textContent).toContain("12 / 13");
  });

  it("não deixa passar do fim", () => {
    paginada(13);
    expect(screen.getByRole("button", { name: "Próxima" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("navigation", { name: /Paginação/i }).textContent).toContain("301-312");
  });

  it("avanca pedindo a página seguinte ao servidor", () => {
    const aoMudarPagina = paginada(2);
    fireEvent.click(screen.getByRole("button", { name: "Próxima" }));
    expect(aoMudarPagina).toHaveBeenCalledWith(3);
  });
});
