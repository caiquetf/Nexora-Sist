import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * Tabelas de preco: o que a tela promete.
 *
 * O caso que importa e o do select do cliente: a lista precisa conter a tabela
 * que ele ja tem, mesmo desativada. Sem ela o select abre vazio, e o proximo
 * "salvar" tira a tabela do cliente sem ninguem ter escolhido isso.
 */

const chamarApi = vi.fn();
const revalidatePath = vi.fn();
const redirecionou = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/navigation", () => ({
  redirect: (destino: string) => redirecionou(destino),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const { PainelDeTabelas } = await import("./painel");
const { FichaDaTabela } = await import("./[tableId]/ficha");
const { TabelaDoCliente } = await import("../parceiros/[partnerId]/tabela-do-cliente");
const { criarTabela, definirPrecoFixo, definirTabelaDoCliente } = await import("./acoes");
const { rotuloDoAjuste } = await import("./tipos");
import type { TabelaDePreco, TabelaDetalhada } from "./tipos";

const nada = vi.fn(async () => ({ ok: true }) as const);

const PAROQUIAS: TabelaDePreco = {
  id: "01a0-paroquias",
  name: "Paróquias",
  adjustmentPercent: "-10.0000",
  isActive: true,
  notes: null,
  itemCount: 1,
  customerCount: 3,
};
const ANTIGA: TabelaDePreco = { ...PAROQUIAS, id: "01a0-antiga", name: "Antiga", isActive: false };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("o ajuste", () => {
  it("por extenso, para o sinal de menos nao sumir na leitura", () => {
    expect(rotuloDoAjuste("-10.0000")).toBe("10% abaixo do preço de venda");
    expect(rotuloDoAjuste("12.5")).toBe("12,5% acima do preço de venda");
    expect(rotuloDoAjuste("0")).toMatch(/sem ajuste/);
  });
});

describe("a lista", () => {
  it("mostra ajuste, contagens e a desativada marcada", () => {
    render(<PainelDeTabelas tabelas={[PAROQUIAS, ANTIGA]} podeGerenciar criar={nada} />);
    expect(screen.getAllByText("10% abaixo do preço de venda")).toHaveLength(2);
    expect(screen.getAllByText(/3 clientes/)).toHaveLength(2);
    expect(screen.getByText("desativada")).toBeTruthy();
  });

  it("quem nao gerencia nao ve o formulario de criacao", () => {
    render(<PainelDeTabelas tabelas={[]} podeGerenciar={false} criar={nada} />);
    expect(screen.queryByRole("button", { name: "Criar" })).toBeNull();
    expect(screen.getByText(/Nenhuma tabela/)).toBeTruthy();
  });
});

describe("a ficha", () => {
  const detalhe: TabelaDetalhada = {
    ...PAROQUIAS,
    items: [
      { productId: "p1", sku: "TER-01", name: "Terço", salePrice: "29.900000", price: "12.000000" },
    ],
  };

  it("mostra o preco de venda ao lado do preco da tabela", () => {
    render(
      <FichaDaTabela
        tabela={detalhe}
        moeda="BRL"
        podeGerenciar
        alterar={nada}
        definirPreco={nada}
        removerPreco={nada}
      />,
    );
    expect(screen.getByText(/29,90/)).toBeTruthy();
    expect(screen.getByText(/12,00/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retirar" })).toBeTruthy();
    // O campo leva o numero, e nao "-10.0000".
    expect((screen.getByLabelText(/Ajuste/) as HTMLInputElement).value).toBe("-10");
  });

  it("so leitura para quem nao gerencia", () => {
    render(
      <FichaDaTabela
        tabela={detalhe}
        moeda="BRL"
        podeGerenciar={false}
        alterar={nada}
        definirPreco={nada}
        removerPreco={nada}
      />,
    );
    expect(screen.queryByRole("button", { name: "Retirar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Gravar preço" })).toBeNull();
  });
});

describe("a tabela do cliente", () => {
  it("o select contem a tabela desativada que o cliente ja tem - e nenhuma outra desativada", () => {
    const outraDesativada = { ...ANTIGA, id: "01a0-outra", name: "Outra velha" };
    render(
      <TabelaDoCliente
        partnerId="c1"
        atual={ANTIGA.id}
        tabelas={[PAROQUIAS, ANTIGA, outraDesativada]}
        podeEscolher
        definir={nada}
      />,
    );
    const select = screen.getByLabelText("Tabela") as HTMLSelectElement;
    expect(select.value).toBe(ANTIGA.id);
    const opcoes = [...select.options].map((o) => o.value);
    expect(opcoes).toEqual(["", PAROQUIAS.id, ANTIGA.id]);
    expect(screen.getByText(/desativada, então vale o preço de venda/)).toBeTruthy();
  });

  it("quem nao mexe em preco ve qual e, sem poder trocar", () => {
    render(
      <TabelaDoCliente
        partnerId="c1"
        atual={PAROQUIAS.id}
        tabelas={[PAROQUIAS]}
        podeEscolher={false}
        definir={nada}
      />,
    );
    expect(screen.queryByLabelText("Tabela")).toBeNull();
    expect(screen.getByText(/Paróquias: 10% abaixo/)).toBeTruthy();
  });
});

describe("as acoes", () => {
  it("percentual com virgula para na tela, sem ir a API", async () => {
    const dados = new FormData();
    dados.set("name", "Revenda");
    dados.set("adjustmentPercent", "-10,5");
    const estado = await criarTabela({ ok: true }, dados);
    expect(estado.ok).toBe(false);
    expect(estado.campos?.adjustmentPercent).toBeTruthy();
    expect(chamarApi).not.toHaveBeenCalled();
  });

  it("criar leva direto a ficha da tabela", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: { id: "01a0-nova" } });
    const dados = new FormData();
    dados.set("name", "Revenda");
    dados.set("adjustmentPercent", "-10");
    await criarTabela({ ok: true }, dados);
    expect(redirecionou).toHaveBeenCalledWith("/tabelas-de-preco/01a0-nova");
  });

  it("codigo que nao existe volta no campo do codigo, sem gravar nada", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: { items: [] } });
    const dados = new FormData();
    dados.set("tableId", "t1");
    dados.set("productCode", "NAO-EXISTE");
    dados.set("price", "12");
    const estado = await definirPrecoFixo({ ok: true }, dados);
    expect(estado.campos?.productCode).toMatch(/Nenhum produto/);
    expect(chamarApi).toHaveBeenCalledTimes(1);
  });

  it("sem tabela escolhida, manda null - e nao texto vazio", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("partnerId", "c1");
    dados.set("priceTableId", "");
    await definirTabelaDoCliente({ ok: true }, dados);
    expect(chamarApi).toHaveBeenCalledWith(
      "/registry/partners/c1/price-table",
      expect.objectContaining({ method: "PUT", body: { priceTableId: null } }),
    );
  });
});
