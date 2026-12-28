import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Etiqueta, type DadosDaEtiqueta } from "./etiqueta";

const DADOS: DadosDaEtiqueta = {
  loja: "Nova Luz no Horizonte",
  codigo: "1000000027099",
  preco: "52,50",
  nome: "Terço Lag.Nsa Sra",
  tamanho: "15",
};

describe("a etiqueta", () => {
  it("de roupa: o tamanho vai ao lado do preço", () => {
    render(<Etiqueta dados={DADOS} modelo="roupa" />);
    expect(screen.getByText("NOVA LUZ NO HORIZONTE")).toBeInTheDocument();
    expect(screen.getByText("1000000027099")).toBeInTheDocument();
    expect(screen.getByText("52,50")).toBeInTheDocument();
    expect(screen.getByText("Tam. 15")).toBeInTheDocument();
    expect(screen.getByText("TERÇO LAG.NSA SRA")).toBeInTheDocument();
  });

  it("de produto: sem o tamanho, mesmo que o produto tenha um", () => {
    render(<Etiqueta dados={DADOS} modelo="produto" />);
    expect(screen.queryByText(/Tam\./)).not.toBeInTheDocument();
  });

  it('de roupa sem tamanho cadastrado não escreve um "Tam." vazio', () => {
    render(<Etiqueta dados={{ ...DADOS, tamanho: null }} modelo="roupa" />);
    expect(screen.queryByText(/Tam\./)).not.toBeInTheDocument();
  });

  it("as barras são as do código: 30 barras num EAN-13", () => {
    // 3 guardas de 2 barras + 12 digitos de 2 barras cada = 30.
    const { container } = render(<Etiqueta dados={DADOS} modelo="produto" />);
    expect(container.querySelectorAll("svg rect")).toHaveLength(30);
  });
});
