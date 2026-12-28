import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const incluirNaFila = vi.fn();
vi.mock("../(app)/produtos/etiquetas/acoes", () => ({
  incluirNaFila: (...a: unknown[]) => incluirNaFila(...a),
}));

const { JanelaDeEtiqueta } = await import("../(app)/produtos/janela-de-etiqueta");
const { BotaoImprimir } = await import("./botoes");

const PRODUTO = {
  id: "0190a0a0-0000-7000-8000-000000000001",
  sku: "0000000032",
  barcode: "1000000032123",
  name: "Erva Breu",
  kind: "goods",
  categoryId: null,
  categoryName: null,
  unitCode: "UN",
  salePrice: "8.00",
  isActive: true,
  variantOf: null,
};

describe("a janela de lançar etiquetas", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("manda o produto para a fila com a quantidade e o modelo, e leva à tela de etiquetas", async () => {
    incluirNaFila.mockResolvedValue({ ok: true, itens: [] });
    render(<JanelaDeEtiqueta produto={PRODUTO} aberta aoFechar={() => {}} />);
    const janela = screen.getByRole("dialog", { name: "Lançar etiquetas" });
    expect(janela).toHaveTextContent("Erva Breu");
    expect(janela).toHaveTextContent("1000000032123");
    // So digitos: "12a" vira 12.
    fireEvent.change(screen.getByLabelText("Quantidade"), { target: { value: "12a" } });
    // Sem escolha de modelo aqui: o tipo de etiqueta e o da ficha do produto.
    expect(screen.queryByLabelText("Modelo")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Mandar para a fila" }));
    });
    expect(incluirNaFila).toHaveBeenCalledWith([{ productId: PRODUTO.id, quantity: 12 }]);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "12 etiquetas de Erva Breu na fila.",
    );
    expect(screen.getByRole("link", { name: "Ir para Etiquetas" })).toHaveAttribute(
      "href",
      "/produtos/etiquetas",
    );
  });

  it("sem quantidade não manda; a recusa da API aparece", async () => {
    incluirNaFila.mockResolvedValue({ ok: false, mensagem: "No máximo 999 etiquetas." });
    render(<JanelaDeEtiqueta produto={{ ...PRODUTO, barcode: null }} aberta aoFechar={() => {}} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("—");
    fireEvent.change(screen.getByLabelText("Quantidade"), { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Mandar para a fila" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Quantidade"), { target: { value: "5" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Mandar para a fila" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("No máximo 999 etiquetas.");
  });

  it("cancelar fecha", () => {
    const fechar = vi.fn();
    render(<JanelaDeEtiqueta produto={PRODUTO} aberta aoFechar={fechar} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(fechar).toHaveBeenCalled();
  });

  it("o botão da folha chama a impressão do navegador", () => {
    const imprimir = vi.spyOn(window, "print").mockImplementation(() => {});
    render(<BotaoImprimir />);
    fireEvent.click(screen.getByRole("button", { name: "Imprimir" }));
    expect(imprimir).toHaveBeenCalled();
  });
});
