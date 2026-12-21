import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * Tela de caracteristicas.
 *
 * O que ela promete: o numero de produtos leva a lista filtrada, o valor
 * desativado continua visivel (riscado), e quem nao gerencia so olha.
 */

vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const { PainelDeAtributos } = await import("./painel");

const SANTO = {
  id: "a-santo",
  name: "Santo / devoção",
  position: 0,
  isActive: true,
  values: [
    { id: "v-bento", value: "São Bento", isActive: true, productCount: 3 },
    { id: "v-velho", value: "Santo antigo", isActive: false, productCount: 1 },
  ],
};
const PACOTE = {
  id: "artigos-religiosos",
  name: "Artigos religiosos",
  description: "Imagens, terços, velas",
  categories: 9,
  attributes: ["Santo / devoção"],
};
const nada = async () => ({ ok: true as const });

afterEach(cleanup);

describe("a tela de caracteristicas", () => {
  it("o numero de produtos leva a lista filtrada por aquele valor", () => {
    render(
      <PainelDeAtributos
        atributos={[SANTO]}
        pacotes={[PACOTE]}
        podeGerenciar
        criar={nada}
        acrescentar={nada}
        alterar={nada}
        aplicar={nada}
      />,
    );
    expect(screen.getByRole("link", { name: "3 produtos" })).toHaveAttribute(
      "href",
      "/produtos?attributeValueId=v-bento",
    );
    expect(screen.getByRole("link", { name: "1 produto" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reativar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aplicar" })).toBeInTheDocument();
  });

  it("quem nao gerencia ve os valores, sem pacote nem botoes", () => {
    render(
      <PainelDeAtributos
        atributos={[SANTO]}
        pacotes={[PACOTE]}
        podeGerenciar={false}
        criar={nada}
        acrescentar={nada}
        alterar={nada}
        aplicar={nada}
      />,
    );
    expect(screen.getByText("São Bento")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("sem nenhuma caracteristica, diz isso", () => {
    render(
      <PainelDeAtributos
        atributos={[]}
        pacotes={[]}
        podeGerenciar
        criar={nada}
        acrescentar={nada}
        alterar={nada}
        aplicar={nada}
      />,
    );
    expect(screen.getByText("Nenhuma característica cadastrada ainda.")).toBeInTheDocument();
  });
});
