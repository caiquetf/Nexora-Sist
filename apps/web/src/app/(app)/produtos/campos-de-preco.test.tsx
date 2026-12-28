import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CamposDePreco } from "./campos-de-preco";

const campo = (rotulo: RegExp) => screen.getByLabelText(rotulo) as HTMLInputElement;
const digitar = async (rotulo: RegExp, valor: string) => {
  await act(async () => {
    fireEvent.change(campo(rotulo), { target: { value: valor } });
  });
};

describe("a linha de preços do produto", () => {
  it("abre o produto do Venda Plus com o markup calculado", () => {
    render(
      <CamposDePreco
        purchasePrice="59.000000"
        costExtraPercent={null}
        costPrice="59.000000"
        salePrice="120.000000"
        erros={undefined}
      />,
    );
    expect(campo(/Preço de compra/).value).toBe("59.00");
    expect(campo(/Preço de custo/).value).toBe("59.00");
    expect(campo(/Markup/).value).toBe("103.39");
    expect(campo(/Preço de venda/).value).toBe("120.00");
  });

  it("com compra, o custo é calculado e não se digita", async () => {
    render(
      <CamposDePreco
        purchasePrice={null}
        costExtraPercent={null}
        costPrice={null}
        salePrice={null}
        erros={undefined}
      />,
    );
    expect(campo(/Custo financeiro/)).toBeDisabled();
    await digitar(/Preço de compra/, "59");
    await digitar(/Custo financeiro/, "10");
    expect(campo(/Preço de custo/).value).toBe("64.90");
    expect(campo(/Preço de custo/).readOnly).toBe(true);
  });

  it("digitar o markup muda o preço de venda", async () => {
    render(
      <CamposDePreco
        purchasePrice="50"
        costExtraPercent={null}
        costPrice="50"
        salePrice={null}
        erros={undefined}
      />,
    );
    await digitar(/Markup/, "100");
    expect(campo(/Preço de venda/).value).toBe("100.00");
  });

  it("mudar a compra muda o markup, e o preço da etiqueta fica onde estava", async () => {
    render(
      <CamposDePreco
        purchasePrice="50"
        costExtraPercent={null}
        costPrice="50"
        salePrice="100"
        erros={undefined}
      />,
    );
    await digitar(/Preço de compra/, "80");
    expect(campo(/Preço de venda/).value).toBe("100.00");
    expect(campo(/Markup/).value).toBe("25.00");
  });

  it("o markup não vai para o servidor: é conta, e não dado", () => {
    render(
      <CamposDePreco
        purchasePrice={null}
        costExtraPercent={null}
        costPrice="10"
        salePrice="20"
        erros={undefined}
      />,
    );
    expect(campo(/Markup/).name).toBe("");
  });
});
