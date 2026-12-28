import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ItemDaFila } from "./tipos";

const acoes = {
  incluirNaFila: vi.fn(),
  alterarNaFila: vi.fn(),
  removerDaFila: vi.fn(),
  limparFila: vi.fn(),
};
const buscarProdutosDaNota = vi.fn();
vi.mock("./acoes", () => ({
  incluirNaFila: (...a: unknown[]) => acoes.incluirNaFila(...a),
  alterarNaFila: (...a: unknown[]) => acoes.alterarNaFila(...a),
  removerDaFila: (...a: unknown[]) => acoes.removerDaFila(...a),
  limparFila: (...a: unknown[]) => acoes.limparFila(...a),
}));
vi.mock("../../compras/entrada/acoes", () => ({
  buscarProdutosDaNota: (...a: unknown[]) => buscarProdutosDaNota(...a),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));

const { FilaDeEtiquetas } = await import("./fila");
const { problemaDaLinha } = await import("./tipos");

const TERCO: ItemDaFila = {
  id: "q-1",
  productId: "p-1",
  sku: "0000000001",
  barcode: "1000000000016",
  name: "Terço de Cristal Azul",
  labelName: "Terço Cristal",
  salePrice: "29.900000",
  size: null,
  quantity: 50,
  model: "produto",
};
const CAMISETA: ItemDaFila = {
  ...TERCO,
  id: "q-2",
  productId: "p-2",
  sku: "0000000002",
  barcode: "1000000000023",
  name: "Camiseta São Jorge",
  labelName: "Camiseta São Jorge",
  salePrice: "60.000000",
  size: "G",
  quantity: 20,
  model: "roupa",
};
const SEM_CODIGO: ItemDaFila = {
  ...TERCO,
  id: "q-3",
  productId: "p-3",
  barcode: null,
  name: "Vela",
};
const ERVA = {
  id: "p-9",
  sku: "0000000009",
  barcode: "1000000000092",
  name: "Erva Arruda",
  unitCode: "UN",
  purchasePrice: null,
  costExtraPercent: null,
  costPrice: null,
  salePrice: "5.00",
};

describe("a fila de etiquetas", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("mostra a fila, o tamanho da roupa, e conta folhas do tipo escolhido a partir da posição", () => {
    const MAIS_TERCOS = {
      ...TERCO,
      id: "q-4",
      productId: "p-4",
      name: "Terço Madeira",
      quantity: 20,
    };
    render(<FilaDeEtiquetas inicial={[TERCO, CAMISETA, SEM_CODIGO, MAIS_TERCOS]} />);
    expect(screen.getByRole("row", { name: "Terço de Cristal Azul" })).toHaveTextContent(
      "na etiqueta: Terço Cristal",
    );
    expect(screen.getByRole("row", { name: "Camiseta São Jorge" })).toHaveTextContent("Tam. G");
    // A linha sem codigo de barras avisa, e nao conta.
    expect(screen.getByRole("row", { name: "Vela" })).toHaveTextContent(/Não sai na folha/);
    const imprimir = screen.getByRole("region", { name: "Imprimir" });
    // Um tipo por vez: 50 + 20 tercos de produto; a vela sem codigo nao conta.
    expect(screen.getByLabelText("Produto (70)")).toBeChecked();
    expect(screen.getByLabelText("Roupa (20)")).not.toBeChecked();
    expect(imprimir).toHaveTextContent("70 etiquetas, 2 folhas");
    expect(within(imprimir).getByRole("link", { name: "Visualizar e imprimir" })).toHaveAttribute(
      "href",
      "/etiquetas?modelo=produto&inicio=1",
    );
    // Comecando na 55: sobram 6 lugares na primeira folha, e 70 vao para 3.
    fireEvent.change(screen.getByLabelText(/Começar na posição/), { target: { value: "55" } });
    expect(imprimir).toHaveTextContent("70 etiquetas, 3 folhas");
    fireEvent.click(screen.getByLabelText("Roupa (20)"));
    expect(imprimir).toHaveTextContent("20 etiquetas, 2 folhas");
    expect(within(imprimir).getByRole("link", { name: "Visualizar e imprimir" })).toHaveAttribute(
      "href",
      "/etiquetas?modelo=roupa&inicio=55",
    );
    fireEvent.change(screen.getByLabelText(/Começar na posição/), { target: { value: "61" } });
    expect(imprimir).toHaveTextContent("A posição vai de 1 a 60.");
    expect(within(imprimir).queryByRole("link")).not.toBeInTheDocument();
  });

  it("busca: um resultado entra direto com a quantidade, no tipo da ficha; vários, escolhe-se", async () => {
    buscarProdutosDaNota.mockResolvedValueOnce({ ok: true, produtos: [ERVA] });
    acoes.incluirNaFila.mockResolvedValue({ ok: true, itens: [TERCO] });
    render(<FilaDeEtiquetas inicial={[]} />);
    expect(screen.getByText(/A fila está vazia/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Produto"), { target: { value: "1000000000092" } });
    fireEvent.change(screen.getByLabelText("Quantidade"), { target: { value: "3x" } });
    // Nao se escolhe o modelo ao incluir: e o tipo de etiqueta da ficha.
    expect(screen.queryByLabelText("Modelo")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Incluir" }));
    });
    expect(acoes.incluirNaFila).toHaveBeenCalledWith([{ productId: "p-9", quantity: 3 }]);
    expect(await screen.findByRole("status")).toHaveTextContent("Erva Arruda: 3 na fila.");
    // A tela mostra a fila que o banco devolveu.
    expect(screen.getByRole("row", { name: "Terço de Cristal Azul" })).toBeInTheDocument();

    buscarProdutosDaNota.mockResolvedValueOnce({
      ok: true,
      produtos: [ERVA, { ...ERVA, id: "p-8", name: "Erva Alecrim" }],
    });
    fireEvent.change(screen.getByLabelText("Produto"), { target: { value: "erva" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Incluir" }));
    });
    const lista = screen.getByRole("list", { name: "Produtos encontrados" });
    await act(async () => {
      fireEvent.click(within(lista).getByRole("button", { name: /Erva Alecrim/ }));
    });
    expect(acoes.incluirNaFila).toHaveBeenLastCalledWith([{ productId: "p-8", quantity: 1 }]);

    buscarProdutosDaNota.mockResolvedValueOnce({ ok: true, produtos: [] });
    fireEvent.change(screen.getByLabelText("Produto"), { target: { value: "nada" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Incluir" }));
    });
    expect(screen.getByRole("status")).toHaveTextContent('Nenhum produto com "nada".');
  });

  it("muda quantidade e modelo da linha; tira da fila só as do tipo impresso, com confirmação", async () => {
    acoes.alterarNaFila.mockResolvedValue({
      ok: true,
      itens: [{ ...TERCO, quantity: 12 }, CAMISETA],
    });
    acoes.removerDaFila.mockResolvedValue({ ok: true, itens: [TERCO] });
    acoes.limparFila.mockResolvedValue({ ok: true, itens: [CAMISETA] });
    render(<FilaDeEtiquetas inicial={[TERCO, CAMISETA]} />);

    const qtd = screen.getByLabelText("Quantidade de Terço de Cristal Azul");
    fireEvent.change(qtd, { target: { value: "12" } });
    await act(async () => {
      fireEvent.keyDown(qtd, { key: "Enter" });
    });
    expect(acoes.alterarNaFila).toHaveBeenCalledWith("q-1", { quantity: 12 });
    expect(screen.getByLabelText("Quantidade de Terço de Cristal Azul")).toHaveValue("12");

    await act(async () => {
      fireEvent.change(screen.getByLabelText("Modelo de Terço de Cristal Azul"), {
        target: { value: "roupa" },
      });
    });
    expect(acoes.alterarNaFila).toHaveBeenLastCalledWith("q-1", { model: "roupa" });

    acoes.alterarNaFila.mockResolvedValueOnce({
      ok: false,
      mensagem: "Esse produto já está na fila nesse modelo.",
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Modelo de Terço de Cristal Azul"), {
        target: { value: "roupa" },
      });
    });
    expect(screen.getByRole("alert")).toHaveTextContent("já está na fila");

    const tirar = () => screen.getByRole("button", { name: "Tirar da fila as de Produto" });
    fireEvent.click(tirar());
    fireEvent.click(screen.getByRole("button", { name: "Manter a fila" }));
    expect(acoes.limparFila).not.toHaveBeenCalled();
    fireEvent.click(tirar());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sim, tirar da fila" }));
    });
    // So as de produto saem; a camiseta continua esperando a vez dela.
    expect(acoes.limparFila).toHaveBeenCalledWith("produto");
    expect(screen.getByRole("row", { name: "Camiseta São Jorge" })).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: "Terço de Cristal Azul" })).toBeNull();
  });

  it("remover tira a linha; quantidade inválida volta ao que era", async () => {
    acoes.removerDaFila.mockResolvedValue({ ok: true, itens: [TERCO] });
    render(<FilaDeEtiquetas inicial={[TERCO, CAMISETA]} />);
    const qtd = screen.getByLabelText("Quantidade de Camiseta São Jorge");
    fireEvent.change(qtd, { target: { value: "" } });
    fireEvent.blur(qtd);
    expect(qtd).toHaveValue("20");
    expect(acoes.alterarNaFila).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remover Camiseta São Jorge" }));
    });
    expect(acoes.removerDaFila).toHaveBeenCalledWith("q-2");
    expect(screen.queryByRole("row", { name: "Camiseta São Jorge" })).not.toBeInTheDocument();
  });

  it("a regra do que não sai na folha", () => {
    expect(problemaDaLinha(TERCO)).toBeNull();
    expect(problemaDaLinha({ ...TERCO, barcode: "123" })).toMatch(/código de barras/);
    // Digito verificador errado nao vira barras que o leitor nao le.
    expect(problemaDaLinha({ ...TERCO, barcode: "1000000000017" })).toMatch(/código de barras/);
    expect(problemaDaLinha({ ...TERCO, salePrice: null })).toMatch(/preço/);
  });
});
