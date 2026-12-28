import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

/**
 * Telas de produto e categoria.
 *
 * O que estes casos protegem: o dinheiro nao passar por ponto flutuante, o
 * filtro de categoria nao esconder o que esta abaixo dela, e a arvore nao
 * oferecer um movimento que a API vai recusar.
 */

const chamarApi = vi.fn();
const revalidatePath = vi.fn();
const redirecionou = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/produtos",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  redirect: (destino: string) => redirecionou(destino),
}));

const { ListaDeProdutos } = await import("./lista");
const { FormularioDeProduto } = await import("./formulario");
const { ArvoreDeCategorias } = await import("../categorias/arvore");
const {
  criarProduto,
  atualizarProduto,
  criarCategoria,
  moverCategoria,
  criarAtributo,
  alterarValor,
  aplicarPacote,
} = await import("./acoes");
import { caminhoDaCategoria } from "./tipos";
import type { CategoriaNaArvore, ProdutoResumo, UnidadeResumo } from "./tipos";

const UNIDADES: UnidadeResumo[] = [
  { id: "u-un", code: "UN", name: "Unidade", decimals: 0, isActive: true },
  { id: "u-kg", code: "KG", name: "Quilo", decimals: 3, isActive: true },
];

const BEBIDAS: CategoriaNaArvore = {
  id: "c-bebidas",
  name: "Bebidas",
  parentId: null,
  path: "/c-bebidas/",
  depth: 0,
  isActive: true,
  productCount: 3,
};
const REFRI: CategoriaNaArvore = {
  id: "c-refri",
  name: "Refrigerantes",
  parentId: "c-bebidas",
  path: "/c-bebidas/c-refri/",
  depth: 1,
  isActive: true,
  productCount: 2,
};

const PRODUTO: ProdutoResumo = {
  id: "p-1",
  sku: "REF-003",
  barcode: "7891234567895",
  name: "Refrigerante Cola 2L",
  kind: "product",
  categoryId: "c-refri",
  categoryName: "Refrigerantes",
  unitCode: "UN",
  salePrice: "9.900000",
  isActive: true,
  variantOf: null,
};

const nada = vi.fn(async () => ({ ok: true as const, mensagem: "" }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a listagem de produtos", () => {
  const desenhar = (over: Partial<Parameters<typeof ListaDeProdutos>[0]> = {}) =>
    render(
      <ListaDeProdutos
        produtos={[PRODUTO]}
        categorias={[BEBIDAS, REFRI]}
        total={1}
        page={1}
        pageSize={25}
        busca=""
        categoria=""
        incluirInativos={false}
        podeGerenciar
        moeda="BRL"
        {...over}
      />,
    );

  it("formata o preço na moeda da empresa, sem fazer conta no navegador", () => {
    // A API devolve o decimal exato como string. Aqui ele so vira texto; nenhuma
    // aritmetica acontece do lado do cliente.
    desenhar();
    expect(screen.getByText(/R\$\s*9,90/)).toBeInTheDocument();
  });

  it("usa a moeda da empresa, e não BRL fixo", () => {
    // O produto foi desenhado para atender mais de um cliente, e o mesmo codigo
    // pode rodar numa empresa que fatura noutra moeda.
    desenhar({ moeda: "USD" });
    expect(screen.getByText(/US\$\s*9,90/)).toBeInTheDocument();
  });

  it("o seletor de categoria mostra o caminho, não só o nome", () => {
    // "Refrigerantes" sozinho e ambiguo quando existe em Bebidas e em Limpeza.
    desenhar();
    expect(screen.getByRole("option", { name: "Bebidas › Refrigerantes" })).toBeInTheDocument();
  });

  it("clicar na linha seleciona o produto, e o Copiar passa a valer para ele", async () => {
    desenhar();
    const copiar = () => screen.getByRole("toolbar", { name: /selecionado/i });
    expect(within(copiar()).getByRole("button", { name: "Copiar" })).toBeDisabled();

    const linha = screen.getByText("REF-003").closest("tr")!;
    await act(async () => {
      fireEvent.click(linha);
    });

    expect(linha).toHaveAttribute("aria-selected", "true");
    expect(within(copiar()).getByText("Refrigerante Cola 2L")).toBeInTheDocument();
    expect(within(copiar()).getByRole("link", { name: "Copiar" })).toHaveAttribute(
      "href",
      "/produtos/novo?copiar=p-1",
    );
  });

  it("Etiqueta abre a janela do produto selecionado, e fecha", async () => {
    desenhar();
    const barra = () => screen.getByRole("toolbar", { name: /selecionado/i });
    expect(within(barra()).getByRole("button", { name: "Etiqueta" })).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByText("REF-003").closest("tr")!);
    });
    fireEvent.click(within(barra()).getByRole("button", { name: "Etiqueta" }));
    const janela = screen.getByRole("dialog", { name: "Lançar etiquetas" });
    expect(janela).toHaveTextContent("Refrigerante Cola 2L");
    fireEvent.click(within(janela).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("clicar no nome ou no Editar não seleciona: faz o que o link faz", async () => {
    desenhar();
    const linha = screen.getByText("REF-003").closest("tr")!;
    await act(async () => {
      fireEvent.click(within(linha).getByRole("link", { name: "Editar" }));
      fireEvent.click(within(linha).getByRole("link", { name: "Refrigerante Cola 2L" }));
    });
    expect(linha).toHaveAttribute("aria-selected", "false");
  });

  it("volta do salvar com o produto salvo já selecionado", () => {
    desenhar({ selecionadoInicial: PRODUTO });
    // O codigo aparece tambem na barra de selecao: procura-se DENTRO da tabela.
    const tabela = screen.getByRole("table");
    expect(within(tabela).getByText("REF-003").closest("tr")).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("o salvo fora da página que a lista mostra continua selecionado na barra", () => {
    desenhar({ produtos: [], total: 2000, selecionadoInicial: PRODUTO });
    const barra = screen.getByRole("toolbar");
    expect(within(barra).getByText("Refrigerante Cola 2L")).toBeInTheDocument();
    expect(within(barra).getByRole("link", { name: "Copiar" })).toBeInTheDocument();
  });

  it("quem só consulta não vê a barra de seleção", () => {
    desenhar({ podeGerenciar: false });
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
  });

  it("distingue lista vazia por filtro de lista vazia por cadastro", () => {
    const { unmount } = desenhar({ produtos: [], total: 0 });
    expect(screen.getByText(/Nenhum produto cadastrado ainda/)).toBeInTheDocument();
    unmount();
    desenhar({ produtos: [], total: 0, busca: "cola" });
    expect(screen.getByText(/Nenhum produto corresponde a este filtro/)).toBeInTheDocument();
  });
});

describe("o caminho da categoria", () => {
  it("monta a trilha do pai ate a folha", () => {
    expect(caminhoDaCategoria(REFRI, [BEBIDAS, REFRI])).toBe("Bebidas › Refrigerantes");
    expect(caminhoDaCategoria(BEBIDAS, [BEBIDAS, REFRI])).toBe("Bebidas");
  });

  it("nao entra em laco se o dado chegar inconsistente", () => {
    // O banco trava a profundidade em 10 niveis; um laco sem teto aqui viraria
    // travamento da tela se um ciclo escapasse.
    const a: CategoriaNaArvore = { ...BEBIDAS, id: "a", parentId: "b" };
    const b: CategoriaNaArvore = { ...BEBIDAS, id: "b", parentId: "a" };
    expect(() => caminhoDaCategoria(a, [a, b])).not.toThrow();
  });
});

describe("o formulário de produto", () => {
  it("pede ponto no preço, antes de a pessoa digitar", () => {
    // Converter formato aqui abriria espaco para "1.234,56" virar 1,234.
    render(
      <FormularioDeProduto categorias={[]} unidades={UNIDADES} acao={async () => ({ ok: true })} />,
    );
    expect(screen.getAllByText("Use ponto: 19.90").length).toBe(2);
  });

  it("traz os campos fiscais desde já", () => {
    // Descobrir na Fase 11 que o NCM nunca foi coletado significaria revisitar
    // o cadastro inteiro do cliente.
    render(
      <FormularioDeProduto categorias={[]} unidades={UNIDADES} acao={async () => ({ ok: true })} />,
    );
    expect(screen.getByLabelText(/NCM/)).toBeInTheDocument();
    expect(screen.getByLabelText(/CEST/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Origem/)).toBeInTheDocument();
  });

  it("remover a unidade do meio remove AQUELA, e não desloca o fator digitado", async () => {
    // Mesmo defeito dos endereços do parceiro, com consequência pior: o fator
    // é o que converte caixa em unidade. Deslocar um fator troca a conversão de
    // duas unidades ao mesmo tempo, e o estoque passa a baixar quantidade
    // errada sem nada na tela indicar por quê.
    render(
      <FormularioDeProduto
        produto={comUnidades([
          { unitId: "u-un", factor: "6", barcode: null },
          { unitId: "u-kg", factor: "12", barcode: null },
          { unitId: "u-un", factor: "24", barcode: null },
        ])}
        categorias={[]}
        unidades={UNIDADES}
        acao={async () => ({ ok: true })}
      />,
    );

    const fatores = () => screen.getAllByLabelText(/Fator/) as HTMLInputElement[];
    await act(async () => {
      fireEvent.change(fatores()[1]!, { target: { value: "18" } });
    });

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Remover/ })[1]!);
    });

    expect(fatores().map((i) => i.value)).toEqual(["6", "24"]);
  });

  it("produto novo: código em branco é aceito, e a unidade já vem em UN", () => {
    // A lista chega em ordem de codigo; sem a escolha, a primeira (CM) viria
    // marcada e a vela entraria vendida por centimetro.
    const unidades: UnidadeResumo[] = [
      { id: "u-cm", code: "CM", name: "Centímetro", decimals: 1, isActive: true },
      { id: "u-dz", code: "DZ", name: "Dúzia", decimals: 0, isActive: false },
      ...UNIDADES,
    ];
    render(
      <FormularioDeProduto categorias={[]} unidades={unidades} acao={async () => ({ ok: true })} />,
    );
    expect(screen.getByLabelText(/Código \(SKU\)/)).not.toBeRequired();
    expect(screen.getByText(/o sistema numera sozinho/i)).toBeInTheDocument();
    const unidade = screen.getByLabelText(/^Unidade/) as HTMLSelectElement;
    expect(unidade.value).toBe("u-un");
    // A desativada nao e oferecida para produto novo.
    expect([...unidade.options].map((o) => o.value)).not.toContain("u-dz");
  });

  it("na edição o código segue obrigatório, e a unidade desativada do produto continua na lista", () => {
    const unidades: UnidadeResumo[] = [
      { id: "u-dz", code: "DZ", name: "Dúzia", decimals: 0, isActive: false },
      ...UNIDADES,
    ];
    const produto = { ...comUnidades([]), unitId: "u-dz" };
    render(
      <FormularioDeProduto
        produto={produto}
        categorias={[]}
        unidades={unidades}
        acao={async () => ({ ok: true })}
      />,
    );
    expect(screen.getByLabelText(/Código \(SKU\)/)).toBeRequired();
    expect((screen.getByLabelText(/^Unidade/) as HTMLSelectElement).value).toBe("u-dz");
  });

  it("cópia: a ficha vem inteira, sem nenhum código que não pode repetir", () => {
    const original = {
      ...comUnidades([{ unitId: "u-kg", factor: "12", barcode: "7891234567895" }]),
      name: "Imagem de São Bento 20cm",
      salePrice: "120.000000",
    };
    render(
      <FormularioDeProduto
        copia={original}
        categorias={[]}
        unidades={UNIDADES}
        acao={async () => ({ ok: true })}
      />,
    );
    expect((document.querySelector('input[name="name"]') as HTMLInputElement).value).toBe(
      "Imagem de São Bento 20cm",
    );
    expect((screen.getByLabelText(/Preço de venda/) as HTMLInputElement).value).toBe("120.00");
    expect((screen.getByLabelText(/Código \(SKU\)/) as HTMLInputElement).value).toBe("");
    expect((document.querySelector('input[name="barcode"]') as HTMLInputElement).value).toBe("");
    // A unidade alternativa vem, sem o codigo de barras dela.
    expect((screen.getAllByLabelText(/Fator/)[0] as HTMLInputElement).value).toBe("12");
    const barrasDaCaixa = document.querySelector('input[name="units.barcode"]') as HTMLInputElement;
    expect(barrasDaCaixa.value).toBe("");
    // Independente: nao entra na familia do copiado.
    expect((document.querySelector('input[name="variantOf"]') as HTMLInputElement).value).toBe("");
  });

  it("começa sem unidade alternativa, e diz isso", () => {
    render(
      <FormularioDeProduto categorias={[]} unidades={UNIDADES} acao={async () => ({ ok: true })} />,
    );
    expect(screen.getByText(/vendido só na unidade base/i)).toBeInTheDocument();
  });
});

describe("as ações de produto", () => {
  it("recusa código de barras inválido sem ir à rede", async () => {
    const dados = new FormData();
    dados.set("sku", "P1");
    dados.set("name", "Produto");
    dados.set("unitId", "01a01111-1111-7111-8111-111111111111");
    dados.set("barcode", "7891234567896");

    const estado = await criarProduto({ ok: true }, dados);

    expect(chamarApi).not.toHaveBeenCalled();
    expect(estado.campos?.barcode).toMatch(/verificador/);
  });

  it("recusa preço com vírgula sem ir à rede", async () => {
    const dados = new FormData();
    dados.set("sku", "P1");
    dados.set("name", "Produto");
    dados.set("unitId", "01a01111-1111-7111-8111-111111111111");
    dados.set("salePrice", "19,90");

    const estado = await criarProduto({ ok: true }, dados);

    expect(chamarApi).not.toHaveBeenCalled();
    expect(estado.campos?.salePrice).toMatch(/ponto/);
  });

  it("apagar o código de barras na tela MANDA apagar, e não some do corpo", async () => {
    // O campo esvaziado virava `undefined`, a chave sumia do JSON e a API lia
    // "não mexa": a tela dizia "Produto atualizado." e o código errado
    // continuava lá. Vazio precisa chegar como `null` - o "apague" do contrato.
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("productId", "01a02222-2222-7222-8222-222222222222");
    dados.set("sku", "P1");
    dados.set("name", "Produto");
    dados.set("unitId", "01a01111-1111-7111-8111-111111111111");
    dados.set("barcode", "");
    dados.set("categoryId", "");

    await atualizarProduto({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith(
      expect.stringContaining("/registry/products/"),
      expect.objectContaining({
        method: "PATCH",
        body: expect.objectContaining({ barcode: null, categoryId: null }),
      }),
    );
  });

  it("o tipo de etiqueta da ficha vai no corpo, e o que não é roupa é produto", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { id: "p-novo" } });
    const base = () => {
      const dados = new FormData();
      dados.set("sku", "P1");
      dados.set("name", "Camiseta");
      dados.set("unitId", "01a01111-1111-7111-8111-111111111111");
      return dados;
    };
    const roupa = base();
    roupa.set("labelModel", "roupa");
    await criarProduto({ ok: true }, roupa);
    expect(chamarApi).toHaveBeenLastCalledWith(
      "/registry/products",
      expect.objectContaining({ body: expect.objectContaining({ labelModel: "roupa" }) }),
    );
    const estranho = base();
    estranho.set("labelModel", "bolsa");
    await criarProduto({ ok: true }, estranho);
    expect(chamarApi).toHaveBeenLastCalledWith(
      "/registry/products",
      expect.objectContaining({ body: expect.objectContaining({ labelModel: "produto" }) }),
    );
  });

  it("a ficha nova começa com a etiqueta de produto", () => {
    render(
      <FormularioDeProduto categorias={[]} unidades={UNIDADES} acao={async () => ({ ok: true })} />,
    );
    expect(screen.getByLabelText("Tipo de etiqueta")).toHaveValue("produto");
  });

  it("não envia a linha de unidade em branco que a tela oferece", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { id: "p-novo" } });
    const dados = new FormData();
    dados.set("sku", "P1");
    dados.set("name", "Produto");
    dados.set("unitId", "01a01111-1111-7111-8111-111111111111");
    dados.append("units.unitId", "");
    dados.append("units.factor", "");

    await criarProduto({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith(
      "/registry/products",
      expect.objectContaining({ body: expect.objectContaining({ units: [] }) }),
    );
  });

  it("depois de cadastrar, volta para a lista com o produto selecionado", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { id: "p-novo" } });
    const dados = new FormData();
    dados.set("sku", "P1");
    dados.set("name", "Produto");
    dados.set("unitId", "01a01111-1111-7111-8111-111111111111");

    await criarProduto({ ok: true }, dados);

    expect(redirecionou).toHaveBeenCalledWith("/produtos?salvo=p-novo");
  });
});

describe("a árvore de categorias", () => {
  const desenhar = (over: Partial<Parameters<typeof ArvoreDeCategorias>[0]> = {}) =>
    render(
      <ArvoreDeCategorias
        categorias={[BEBIDAS, REFRI]}
        unidades={UNIDADES}
        podeGerenciar
        criar={nada}
        mover={nada}
        remover={nada}
        criarUnidade={nada}
        {...over}
      />,
    );

  it("não oferece mover a categoria para dentro dela mesma", async () => {
    // A API recusaria depois do clique. Oferecer o que vai falhar e pior do que
    // nao oferecer: a pessoa tenta, recebe erro, e nao entende o que fez.
    desenhar();
    const seletor = screen.getByLabelText("Mover Bebidas para");
    const opcoes = [...seletor.querySelectorAll("option")].map((o) => o.textContent);
    expect(opcoes).not.toContain("Bebidas");
    expect(opcoes).not.toContain("Bebidas › Refrigerantes");
    expect(opcoes).toContain("— raiz —");
  });

  it("mostra quantos produtos há na subárvore", () => {
    // E a pergunta seguinte de quem olha a arvore: "posso apagar esta?".
    desenhar();
    expect(screen.getByText("3 produtos")).toBeInTheDocument();
    expect(screen.getByText("2 produtos")).toBeInTheDocument();
  });

  it("quem não gerencia vê a árvore sem os controles", () => {
    desenhar({ podeGerenciar: false });
    expect(screen.getByText("Bebidas")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mover" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Criar categoria" })).not.toBeInTheDocument();
  });

  it("avisa quando não há unidade nenhuma", () => {
    // Sem ao menos uma nao e possivel cadastrar produto, e a tela de produto
    // teria um `<select>` vazio.
    desenhar({ unidades: [] });
    expect(screen.getByText(/não é possível cadastrar produto/i)).toBeInTheDocument();
  });
});

describe("as ações de categoria", () => {
  it("mover para vazio significa RAIZ, e não 'não mexa'", async () => {
    // Confundir os dois deixaria a categoria presa onde esta para sempre.
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("categoryId", "c-refri");
    dados.set("parentId", "");

    await moverCategoria({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith(
      "/registry/categories/c-refri",
      expect.objectContaining({ body: expect.objectContaining({ parentId: null }) }),
    );
  });

  it("criar categoria revalida também a tela de produtos", async () => {
    // O seletor de categoria da tela de produto ficaria desatualizado, e a
    // categoria nova nao apareceria ate alguem recarregar.
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("name", "Mercearia");

    await criarCategoria({ ok: true }, dados);

    expect(revalidatePath).toHaveBeenCalledWith("/produtos");
  });
});

/** Um produto so com o que este caso precisa: a lista de unidades. */
function comUnidades(
  unidades: readonly import("./tipos").UnidadeDoProduto[],
): import("./tipos").ProdutoDetalhe {
  return {
    ...PRODUTO,
    description: null,
    unitId: "u-un",
    labelName: null,
    purchasePrice: null,
    costExtraPercent: null,
    costPrice: null,
    maxDiscountPercent: null,
    maxDiscountAmount: null,
    netWeight: null,
    grossWeight: null,
    width: null,
    height: null,
    depthCm: null,
    ncm: null,
    cest: null,
    taxOrigin: null,
    units: unidades,
    attributes: [],
    variants: [],
  };
}

describe("caracteristicas e variacoes", () => {
  const SANTO = {
    id: "a-santo",
    name: "Santo / devoção",
    position: 0,
    isActive: true,
    values: [
      { id: "v-bento", value: "São Bento", isActive: true, productCount: 3 },
      { id: "v-antigo", value: "Santo antigo", isActive: false, productCount: 1 },
    ],
  };

  it("o filtro mantem o valor escolhido, mesmo desativado", () => {
    // Sem a opcao, o seletor mostraria "Todas" com a lista filtrada - e a
    // pessoa concluiria que o catalogo encolheu.
    render(
      <ListaDeProdutos
        produtos={[PRODUTO]}
        categorias={[BEBIDAS, REFRI]}
        total={1}
        page={1}
        pageSize={25}
        busca=""
        categoria=""
        incluirInativos={false}
        podeGerenciar
        moeda="BRL"
        atributos={[SANTO]}
        valorDeAtributo="v-antigo"
      />,
    );
    const seletor = screen.getByLabelText("Característica") as HTMLSelectElement;
    expect(seletor.value).toBe("v-antigo");
  });

  it("valor desativado nao e sugerido no filtro sem estar escolhido", () => {
    render(
      <ListaDeProdutos
        produtos={[PRODUTO]}
        categorias={[BEBIDAS, REFRI]}
        total={1}
        page={1}
        pageSize={25}
        busca=""
        categoria=""
        incluirInativos={false}
        podeGerenciar
        moeda="BRL"
        atributos={[SANTO]}
      />,
    );
    expect(screen.queryByRole("option", { name: "Santo antigo" })).toBeNull();
    expect(screen.getByRole("option", { name: "São Bento" })).toBeTruthy();
  });

  it("o produto leva as caracteristicas e a variacao, e o vazio vai junto", async () => {
    // O vazio e o que tira a caracteristica na edicao: omiti-lo deixaria o
    // valor antigo gravado.
    chamarApi.mockResolvedValueOnce({ ok: true, data: { id: "p-2" } });
    const dados = new FormData();
    dados.set("sku", "IMG-030");
    dados.set("name", "Nossa Senhora Aparecida 30 cm");
    dados.set("unitId", "01a01111-1111-7111-8111-111111111111");
    dados.set("salePrice", "89.90");
    dados.set("variantOf", "01a02222-2222-7222-8222-222222222222");
    dados.append("attributes.attributeId", "01a03333-3333-7333-8333-333333333333");
    dados.append("attributes.value", " Resina ");
    dados.append("attributes.attributeId", "01a04444-4444-7444-8444-444444444444");
    dados.append("attributes.value", "");

    await criarProduto({ ok: true }, dados);

    const corpo = (chamarApi.mock.calls[0]?.[1] as { body: Record<string, unknown> }).body;
    expect(corpo.variantOf).toBe("01a02222-2222-7222-8222-222222222222");
    expect(corpo.attributes).toEqual([
      { attributeId: "01a03333-3333-7333-8333-333333333333", value: "Resina" },
      { attributeId: "01a04444-4444-7444-8444-444444444444", value: "" },
    ]);
  });

  it("a caracteristica nova leva um valor por linha, sem linha vazia", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("name", "Tradição");
    dados.set("values", "Católica\r\n\n  Ortodoxa  \n");

    const estado = await criarAtributo({ ok: true }, dados);

    expect(estado.ok).toBe(true);
    expect(chamarApi).toHaveBeenCalledWith(
      "/registry/attributes",
      expect.objectContaining({
        body: expect.objectContaining({ name: "Tradição", values: ["Católica", "Ortodoxa"] }),
      }),
    );
  });

  it("desativar valor manda isActive false, e nao o texto", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("attributeId", "a-santo");
    dados.set("valueId", "v-bento");
    dados.set("isActive", "false");

    await alterarValor({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith("/registry/attributes/a-santo/values/v-bento", {
      method: "PATCH",
      body: { isActive: false },
    });
  });

  it("pacote ja aplicado diz que nada mudou, em vez de comemorar", async () => {
    chamarApi.mockResolvedValueOnce({
      ok: true,
      data: { categoriesCreated: 0, attributesCreated: 0, valuesCreated: 0 },
    });
    const dados = new FormData();
    dados.set("packId", "artigos-religiosos");

    const estado = await aplicarPacote({ ok: true }, dados);

    expect(estado.mensagem).toContain("já estava aplicado");
  });

  it("pacote com id estranho nao vai a rede: vira caminho da URL", async () => {
    const dados = new FormData();
    dados.set("packId", "../companies");

    const estado = await aplicarPacote({ ok: true }, dados);

    expect(estado.ok).toBe(false);
    expect(chamarApi).not.toHaveBeenCalled();
  });
});

describe("o formulario com familia e caracteristicas", () => {
  const MATERIAL = {
    id: "a-mat",
    name: "Material",
    position: 0,
    isActive: true,
    values: [{ id: "v-res", value: "Resina", isActive: true, productCount: 1 }],
  };
  const VARIACAO = {
    ...comUnidades([]),
    id: "p-30",
    sku: "NSA-30",
    name: "Aparecida 30 cm",
    variantOf: "p-main",
    attributes: [
      { attributeId: "a-mat", attributeName: "Material", valueId: "v-res", value: "Resina" },
    ],
    variants: [
      {
        id: "p-main",
        sku: "NSA",
        name: "Aparecida",
        salePrice: null,
        isActive: true,
        isMain: true,
      },
      {
        id: "p-30",
        sku: "NSA-30",
        name: "Aparecida 30 cm",
        salePrice: "9",
        isActive: true,
        isMain: false,
      },
    ],
  };

  it("nova variacao a partir de uma variacao vai para o PRINCIPAL, sem o codigo", () => {
    // Variacao de variacao o banco recusa; a tela ja aponta para o principal.
    const { container } = render(
      <FormularioDeProduto
        modelo={VARIACAO}
        categorias={[]}
        unidades={UNIDADES}
        atributos={[MATERIAL]}
        acao={async () => ({ ok: true })}
      />,
    );
    const oculto = container.querySelector('input[name="variantOf"]') as HTMLInputElement;
    expect(oculto.value).toBe("p-main");
    expect((container.querySelector('input[name="sku"]') as HTMLInputElement).value).toBe("");
    expect(
      (container.querySelector('input[name="attributes.value"]') as HTMLInputElement).value,
    ).toBe("Resina");
  });

  it("a ficha mostra a familia, com o principal marcado e link para as outras", () => {
    render(
      <FormularioDeProduto
        produto={VARIACAO}
        categorias={[]}
        unidades={UNIDADES}
        atributos={[MATERIAL]}
        acao={async () => ({ ok: true })}
      />,
    );
    expect(screen.getByText("principal")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Aparecida" })).toHaveAttribute(
      "href",
      "/produtos/p-main",
    );
    expect(screen.getByRole("link", { name: "Nova variação" })).toHaveAttribute(
      "href",
      "/produtos/novo?de=p-30",
    );
  });
});
