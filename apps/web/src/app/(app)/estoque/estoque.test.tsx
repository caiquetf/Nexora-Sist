import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * Telas do Estoque.
 *
 * O que estes casos protegem nao e o desenho: e o que a tela PROMETE. Um saldo
 * lido errado no balcao vira mercadoria vendida que nao existe, e a descoberta
 * acontece com o cliente na frente.
 */

const chamarApi = vi.fn();
const revalidatePath = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/estoque",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const { ListaDeSaldos } = await import("./lista");
const { Lancamento } = await import("./lancamento");
const { PainelDeQuebras } = await import("./quebras/painel");
const { lancarMovimento, transferir, definirLimites, registrarQuebra } = await import("./acoes");
import type { DepositoResumo, LinhaDeSaldo } from "./tipos";

const CD: DepositoResumo = {
  id: "01a0-cd",
  branchId: "01a0-matriz",
  code: "CD",
  name: "Centro de distribuição",
  isDefault: true,
  isActive: true,
  allowNegative: false,
};
const LOJA: DepositoResumo = {
  ...CD,
  id: "01a0-loja",
  code: "LOJA",
  name: "Loja",
  isDefault: false,
};

const PRODUTOS = [{ id: "01a0-arroz", sku: "ARR-005", name: "Arroz 5kg" }];

function saldo(parcial: Partial<LinhaDeSaldo> = {}): LinhaDeSaldo {
  return {
    warehouseId: CD.id,
    warehouseName: CD.name,
    productId: PRODUTOS[0]!.id,
    sku: "ARR-005",
    productName: "Arroz 5kg",
    unitCode: "UN",
    quantity: "10.000000",
    averageCost: "21.100000",
    minimum: null,
    maximum: null,
    ...parcial,
  };
}

/** A lista com a paginacao que a tela passa; os casos falam do conteudo. */
function renderLista(saldos: LinhaDeSaldo[], moeda = "BRL") {
  return render(
    <ListaDeSaldos
      saldos={saldos}
      moeda={moeda}
      vazio="vazio"
      total={saldos.length}
      page={1}
      pageSize={50}
    />,
  );
}

afterEach(() => {
  cleanup();
  // `reset`, e nao `clear`: os casos abaixo encadeiam respostas com
  // `mockResolvedValueOnce`, e uma fila que sobrevive ao caso seguinte faz um
  // teste passar por causa do anterior.
  vi.resetAllMocks();
});

describe("a lista de saldo", () => {
  it("mostra a quantidade com a unidade, e sem os zeros do banco", () => {
    // "10.000000" e o que o `numeric(18,6)` devolve; ninguem conta estoque
    // assim, e a coluna precisa ser lida de relance.
    renderLista([saldo()]);
    expect(screen.getByText("10")).toBeInTheDocument();
    expect(screen.getByText("UN")).toBeInTheDocument();
  });

  it("distingue negativo de abaixo do minimo: pedem acoes diferentes", () => {
    // Negativo e lancamento faltando - procura-se a entrada que ninguem deu.
    // Abaixo do minimo e reposicao - compra-se mais. A mesma cor para os dois
    // manda a pessoa fazer a coisa errada.
    renderLista([
      saldo({ quantity: "-3.000000", productId: "p1", warehouseId: "w1" }),
      saldo({ quantity: "2.000000", minimum: "10.000000", productId: "p2", warehouseId: "w2" }),
      saldo({ quantity: "50.000000", minimum: "10.000000", productId: "p3", warehouseId: "w3" }),
    ]);
    expect(screen.getByText("Negativo")).toBeInTheDocument();
    expect(screen.getByText("Abaixo do mínimo")).toBeInTheDocument();
    expect(screen.getByText("Normal")).toBeInTheDocument();
  });

  it("usa a moeda da empresa, e nao BRL fixo", () => {
    // O produto atende mais de um cliente, e o mesmo codigo pode rodar numa
    // empresa que fatura noutra moeda.
    renderLista([saldo({ averageCost: "21.100000" })], "USD");
    expect(screen.getByText(/US\$|\$/)).toBeInTheDocument();
  });

  it("produto sem cadastro visivel nao some da tela", () => {
    // O saldo dele existe. Esconde-lo faria a soma da tela discordar do banco
    // sem explicacao nenhuma.
    renderLista([saldo({ productName: "(produto removido do cadastro)", sku: "" })]);
    expect(screen.getByText(/removido do cadastro/)).toBeInTheDocument();
  });
});

describe("o lancamento", () => {
  it("o custo unitario so aparece na ENTRADA", async () => {
    // A saida consome o custo medio. Um campo visivel que o sistema ignora e
    // pior do que campo nenhum: a pessoa preenche e acredita que foi usado.
    render(
      <Lancamento
        depositos={[CD]}
        produtos={PRODUTOS}
        lancar={async () => ({ ok: true })}
        transferir={async () => ({ ok: true })}
      />,
    );
    expect(screen.getByLabelText(/Custo unitário/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "out" } });
    });
    expect(screen.queryByLabelText(/Custo unitário/)).not.toBeInTheDocument();
  });

  it("a transferencia troca o deposito unico por origem e destino", async () => {
    render(
      <Lancamento
        depositos={[CD, LOJA]}
        produtos={PRODUTOS}
        lancar={async () => ({ ok: true })}
        transferir={async () => ({ ok: true })}
      />,
    );

    await act(async () => {
      fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "transfer" } });
    });
    // O rotulo acessivel carrega o "(obrigatório)" que o campo acrescenta para
    // quem usa leitor de tela, entao a busca e por prefixo.
    expect(screen.getByLabelText(/^De\b/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Para\b/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Depósito/)).not.toBeInTheDocument();
  });

  it("nao oferece deposito inativo: ele nao recebe movimento", () => {
    render(
      <Lancamento
        depositos={[CD, { ...LOJA, isActive: false }]}
        produtos={PRODUTOS}
        lancar={async () => ({ ok: true })}
        transferir={async () => ({ ok: true })}
      />,
    );
    const opcoes = screen.getByLabelText(/^Depósito/).querySelectorAll("option");
    expect([...opcoes].map((o) => o.textContent)).toEqual([
      "Escolha",
      "CD — Centro de distribuição",
    ]);
  });
});

describe("as acoes", () => {
  it("recusa quantidade zero sem ir a rede", async () => {
    // Zero nao e movimento: seria uma linha no historico que nao explica nada.
    const dados = new FormData();
    dados.set("warehouseId", "01a01111-1111-7111-8111-111111111111");
    dados.set("productId", "01a02222-2222-7222-8222-222222222222");
    dados.set("kind", "in");
    dados.set("quantity", "0");

    const estado = await lancarMovimento({ ok: true }, dados);

    expect(chamarApi).not.toHaveBeenCalled();
    expect(estado.campos?.quantity).toMatch(/maior que zero/);
  });

  it("recusa transferir para o MESMO deposito sem ir a rede", async () => {
    const mesmo = "01a01111-1111-7111-8111-111111111111";
    const dados = new FormData();
    dados.set("origemId", mesmo);
    dados.set("destinoId", mesmo);
    dados.set("productId", "01a02222-2222-7222-8222-222222222222");
    dados.set("quantity", "5");

    const estado = await transferir({ ok: true }, dados);

    expect(chamarApi).not.toHaveBeenCalled();
    expect(estado.campos?.destinoId).toMatch(/mesmo depósito/);
  });

  it("recusa maximo abaixo do minimo: seria alerta que nunca desliga", async () => {
    const dados = new FormData();
    dados.set("warehouseId", "01a01111-1111-7111-8111-111111111111");
    dados.set("productId", "01a02222-2222-7222-8222-222222222222");
    dados.set("minimum", "10");
    dados.set("maximum", "5");

    const estado = await definirLimites({ ok: true }, dados);

    expect(chamarApi).not.toHaveBeenCalled();
    expect(estado.campos?.maximum).toMatch(/menor que o mínimo/);
  });

  it("acha o produto pelo CODIGO digitado, sem lista com o catalogo inteiro", async () => {
    // Numa instalacao com 200 mil produtos, uma lista com os 200 primeiros
    // esconde o resto - e a pessoa conclui que o produto nao existe.
    chamarApi
      .mockResolvedValueOnce({
        ok: true,
        data: {
          items: [
            {
              id: "01a03333-3333-7333-8333-333333333333",
              sku: "ARR-005",
              barcode: "7891234567895",
            },
          ],
        },
      })
      .mockResolvedValueOnce({ ok: true, data: { saldoDepois: "12.000000" } });

    const dados = new FormData();
    dados.set("warehouseId", "01a01111-1111-7111-8111-111111111111");
    dados.set("productCode", "arr-005");
    dados.set("kind", "in");
    dados.set("quantity", "12");

    const estado = await lancarMovimento({ ok: true }, dados);

    expect(estado.ok).toBe(true);
    expect(chamarApi).toHaveBeenLastCalledWith(
      "/inventory/moves",
      expect.objectContaining({
        body: expect.objectContaining({ productId: "01a03333-3333-7333-8333-333333333333" }),
      }),
    );
  });

  it("codigo que nao existe volta como erro NO CAMPO, e nao vira movimento", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: { items: [] } });

    const dados = new FormData();
    dados.set("warehouseId", "01a01111-1111-7111-8111-111111111111");
    dados.set("productCode", "NAO-EXISTE");
    dados.set("kind", "in");
    dados.set("quantity", "1");

    const estado = await lancarMovimento({ ok: true }, dados);

    expect(estado.ok).toBe(false);
    expect(estado.campos?.productCode).toMatch(/Nenhum produto/);
    expect(chamarApi).toHaveBeenCalledTimes(1);
  });

  it("busca por aproximacao NAO lanca: exige codigo exato", async () => {
    // Lancar movimento no produto errado e o pior desfecho possivel aqui.
    chamarApi.mockResolvedValueOnce({
      ok: true,
      data: { items: [{ id: "a", sku: "ARR-0051", barcode: null }] },
    });

    const dados = new FormData();
    dados.set("warehouseId", "01a01111-1111-7111-8111-111111111111");
    dados.set("productCode", "ARR-005");
    dados.set("kind", "in");
    dados.set("quantity", "1");

    const estado = await lancarMovimento({ ok: true }, dados);
    expect(estado.ok).toBe(false);
    expect(chamarApi).toHaveBeenCalledTimes(1);
  });

  it("o saldo resultante volta na mensagem: e o que a pessoa confere", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { saldoDepois: "42.000000" } });
    const dados = new FormData();
    dados.set("warehouseId", "01a01111-1111-7111-8111-111111111111");
    dados.set("productId", "01a02222-2222-7222-8222-222222222222");
    dados.set("kind", "in");
    dados.set("quantity", "2");

    const estado = await lancarMovimento({ ok: true }, dados);

    expect(estado.ok).toBe(true);
    expect(estado.mensagem).toContain("42.000000");
    expect(revalidatePath).toHaveBeenCalledWith("/estoque");
  });
});

describe("a quebra", () => {
  function quebra(): FormData {
    const dados = new FormData();
    dados.set("warehouseId", "01a01111-1111-7111-8111-111111111111");
    dados.set("productId", "01a03333-3333-7333-8333-333333333333");
    dados.set("quantity", "1");
    dados.set("reason", "caiu da prateleira");
    return dados;
  }

  it("sem motivo nao vai a rede: quebra sem explicacao e perda sem dono", async () => {
    const dados = quebra();
    dados.set("reason", "");

    const estado = await registrarQuebra({ ok: true }, dados);

    expect(estado.ok).toBe(false);
    expect(estado.campos?.reason).toBeTruthy();
    expect(chamarApi).not.toHaveBeenCalled();
  });

  it("nao manda custo: quem fixa e o banco, pelo custo medio", async () => {
    // Se a tela mandasse o custo, quem lanca a quebra escolheria quanto ela
    // valeu - e o relatorio de perda passaria a dizer o que ele quisesse.
    chamarApi.mockResolvedValueOnce({ ok: true, data: { saldoDepois: "4.000000" } });
    const dados = quebra();
    dados.set("unitCost", "0.01");

    const estado = await registrarQuebra({ ok: true }, dados);

    expect(estado.ok).toBe(true);
    expect(estado.mensagem).toContain("4.000000");
    const corpo = (chamarApi.mock.calls[0]?.[1] as { body: Record<string, unknown> }).body;
    expect(chamarApi.mock.calls[0]?.[0]).toBe("/inventory/losses");
    expect(corpo).not.toHaveProperty("unitCost");
    expect(revalidatePath).toHaveBeenCalledWith("/estoque/quebras");
  });
});

describe("a tela de quebras", () => {
  const RELATORIO = {
    from: "2026-12-01",
    to: "2026-12-21",
    totalQuantity: "2.000000",
    totalCost: "40.000000",
    items: [
      {
        id: "m-1",
        occurredAt: "2026-12-20T15:00:00Z",
        productId: "p-1",
        sku: "IMG-30",
        productName: "São Bento 30 cm",
        warehouseName: "Loja",
        quantity: "2.000000",
        unitCost: "20.000000",
        total: "40.000000",
        reason: "caiu da prateleira",
        createdBy: null,
        reversed: false,
      },
      {
        id: "m-2",
        occurredAt: "2026-12-19T15:00:00Z",
        productId: "p-2",
        sku: "TER-01",
        productName: "Terço",
        warehouseName: "Loja",
        quantity: "1.000000",
        unitCost: "5.000000",
        total: "5.000000",
        reason: "lancada por engano",
        createdBy: null,
        reversed: true,
      },
    ],
  };

  it("mostra o total perdido e marca a estornada", () => {
    render(
      <PainelDeQuebras
        relatorio={RELATORIO}
        depositos={[CD, LOJA]}
        deposito=""
        moeda="BRL"
        podeRegistrar
        registrar={async () => ({ ok: true })}
      />,
    );
    expect(screen.getAllByText(/40,00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Estornada").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Registrar quebra").length).toBeGreaterThan(0);
  });

  it("sem permissao de ajuste, so o relatorio", () => {
    render(
      <PainelDeQuebras
        relatorio={{ ...RELATORIO, items: [] }}
        depositos={[CD]}
        deposito=""
        moeda="BRL"
        podeRegistrar={false}
        registrar={async () => ({ ok: true })}
      />,
    );
    expect(screen.queryByText("Registrar quebra")).toBeNull();
    expect(screen.getAllByText("Nenhuma quebra no período.").length).toBeGreaterThan(0);
  });
});
