import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * O cartao fidelidade na tela: a regra abre no que a loja tem, a lista aponta
 * quem esta com premio, e a acao recusa "dez" e meio selo antes de sair daqui.
 */

const chamarApi = vi.fn();
const revalidatePath = vi.fn();

vi.mock("../../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/vendas/fidelidade",
  useSearchParams: () => new URLSearchParams(),
}));

const { ListaDeCartoes, RegraDoCartao } = await import("./painel");
const { resumoDaRegra } = await import("./tipos");
const { buscarClientes, cartaoDoCliente, definirPrograma } = await import("./acoes");

const PROGRAMA = {
  isActive: true,
  stepAmount: "100.000000",
  stampsForReward: 10,
  rewardAmount: "150.000000",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a tela do cartao", () => {
  it("resume a regra como a loja fala", () => {
    expect(resumoDaRegra(PROGRAMA, "BRL")).toMatch(
      /Um selo a cada R\$\s100,00.*10 selos \(R\$\s1\.000,00 em compras\) valem R\$\s150,00/,
    );
  });

  it("a regra abre no que a loja tem", () => {
    render(<RegraDoCartao programa={PROGRAMA} moeda="BRL" definirPrograma={vi.fn()} />);
    expect((screen.getByLabelText(/Cartão fidelidade ligado/) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByLabelText(/Selos para o prêmio/) as HTMLInputElement).value).toBe("10");
    expect((screen.getByLabelText(/Valor do prêmio/) as HTMLInputElement).value).toBe("150");
  });

  it("a lista marca quem ja tem o premio", () => {
    render(
      <ListaDeCartoes
        pagina={{
          page: 1,
          pageSize: 50,
          total: 2,
          programa: PROGRAMA,
          items: [
            { customerId: "a", customerName: "Maria", stamps: 12 },
            { customerId: "b", customerName: "José", stamps: 3 },
          ],
        }}
      />,
    );
    expect(screen.getByLabelText("12 de 10 selos")).toBeInTheDocument();
    expect(screen.getAllByText("prêmio disponível")).toHaveLength(1);
  });
});

describe("as acoes", () => {
  const regra = (selos: string, ligado = true) => {
    const f = new FormData();
    if (ligado) f.set("isActive", "on");
    f.set("stepAmount", "100");
    f.set("stampsForReward", selos);
    f.set("rewardAmount", "150");
    return f;
  };

  it("selo que nao e inteiro nem sai da tela", async () => {
    for (const ruim of ["dez", "10.5", "", "-1"]) {
      const r = await definirPrograma({ ok: true }, regra(ruim));
      expect(r.ok).toBe(false);
    }
    expect(chamarApi).not.toHaveBeenCalled();
  });

  it("manda numero e booleano, e desligado e false - e nao a string", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    await definirPrograma({ ok: true }, regra("10", false));
    expect(chamarApi).toHaveBeenCalledWith(
      "/sales/loyalty/program",
      expect.objectContaining({
        body: { isActive: false, stepAmount: "100", stampsForReward: 10, rewardAmount: "150" },
      }),
    );
  });

  it("a recusa da API volta para a tela", async () => {
    chamarApi.mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION_FAILED", message: "valor", details: [], traceId: "t" },
    });
    expect((await definirPrograma({ ok: true }, regra("10"))).ok).toBe(false);
  });

  it("busca curta nao vai a API; a busca usa o nome fantasia quando houver", async () => {
    expect(await buscarClientes("M")).toEqual({ ok: true, clientes: [] });
    expect(chamarApi).not.toHaveBeenCalled();
    chamarApi.mockResolvedValue({
      ok: true,
      data: {
        items: [
          { id: "1", legalName: "Maria da Silva ME", tradeName: "Lojinha", document: "1" },
          { id: "2", legalName: "José", tradeName: null, document: null },
        ],
      },
    });
    const r = await buscarClientes("lo");
    expect(r).toEqual({
      ok: true,
      clientes: [
        { id: "1", nome: "Lojinha", documento: "1" },
        { id: "2", nome: "José", documento: null },
      ],
    });
    chamarApi.mockResolvedValue({ ok: false, error: { message: "fora" } });
    expect(await buscarClientes("lo")).toEqual({ ok: false, mensagem: "fora" });
  });

  it("o cartao do cliente, ou a recusa com a frase", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: { stamps: 3 } });
    expect(await cartaoDoCliente("c")).toMatchObject({ ok: true, cartao: { stamps: 3 } });
    chamarApi.mockResolvedValueOnce({ ok: false, error: { message: "não" } });
    expect(await cartaoDoCliente("c")).toEqual({ ok: false, mensagem: "não" });
  });
});
