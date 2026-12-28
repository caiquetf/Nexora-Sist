import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { JanelaDeEtiqueta } from "../(app)/produtos/janela-de-etiqueta";
import { BotaoImprimir } from "./botoes";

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

describe("a janela da etiqueta", () => {
  afterEach(cleanup);

  it("mostra nome e códigos, e manda para a folha pelo endereço", () => {
    render(<JanelaDeEtiqueta produto={PRODUTO} aberta aoFechar={() => {}} />);
    const janela = screen.getByRole("dialog", { name: "Imprimir etiquetas" });
    expect(janela).toHaveTextContent("Erva Breu");
    expect(janela).toHaveTextContent("0000000032");
    expect(janela).toHaveTextContent("1000000032123");
    const form = janela.querySelector("form")!;
    expect(form.getAttribute("action")).toBe("/etiquetas");
    expect(form.getAttribute("method")).toBe("get");
    expect((form.querySelector('input[name="produto"]') as HTMLInputElement).value).toBe(
      PRODUTO.id,
    );
  });

  it("quantidade e posição só aceitam número", () => {
    render(<JanelaDeEtiqueta produto={PRODUTO} aberta aoFechar={() => {}} />);
    const qtd = screen.getByLabelText("Quantidade") as HTMLInputElement;
    fireEvent.change(qtd, { target: { value: "12a,5" } });
    expect(qtd.value).toBe("125");
    const inicio = screen.getByLabelText(/Começar na posição/) as HTMLInputElement;
    fireEvent.change(inicio, { target: { value: "5x8" } });
    expect(inicio.value).toBe("58");
    fireEvent.change(qtd, { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Gerar etiquetas" })).toBeDisabled();
  });

  it("cancelar fecha, e sem código de barras mostra o traço", () => {
    const fechar = vi.fn();
    render(<JanelaDeEtiqueta produto={{ ...PRODUTO, barcode: null }} aberta aoFechar={fechar} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("—");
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
