import { afterEach, describe, expect, it, vi } from "vitest";

const chamarApi = vi.fn();
vi.mock("../../../../lib/acoes", () => ({ chamarApi: (...a: unknown[]) => chamarApi(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { lancarNota, reconhecerNfe, buscarProdutosDaNota } = await import("./acoes");

const CORPO = {
  branchId: "b",
  supplierId: "s",
  warehouseId: "w",
  invoiceNumber: "1",
  invoiceSeries: "",
  invoiceKey: "",
  receivedAt: "2026-12-28",
  freight: "",
  insurance: "",
  otherCosts: "",
  discount: "",
  generatePayable: false,
  paymentTerms: "",
  notes: "",
  items: [],
};

describe("as ações da entrada por nota", () => {
  afterEach(() => vi.clearAllMocks());

  it("manda o corpo como objeto: quem converte em JSON é a chamada da API", async () => {
    // Defeito de verdade: o corpo ia ja convertido, a chamada convertia de
    // novo, e a API recebia um texto entre aspas no lugar da nota.
    chamarApi.mockResolvedValue({
      ok: true,
      data: { compra: { id: "o", recebimentos: [{ receiptNumber: "REC1" }] }, avisos: [] },
    });
    const r = await lancarNota(CORPO);
    expect(chamarApi).toHaveBeenCalledWith("/purchases/invoice-entries", {
      method: "POST",
      body: CORPO,
    });
    expect(r).toEqual({ ok: true, orderId: "o", recebimento: "REC1", avisos: [] });
  });

  it("a recusa da API volta com os campos", async () => {
    chamarApi.mockResolvedValue({
      ok: false,
      error: {
        message: "Confira",
        traceId: "t",
        details: [{ field: "invoiceNumber", message: "obrigatório" }],
      },
    });
    expect(await lancarNota(CORPO)).toEqual({
      ok: false,
      mensagem: "Confira",
      campos: { invoiceNumber: "obrigatório" },
      traceId: "t",
    });
  });

  it("fornecedor só pelo CNPJ exato; item pelo código ligado, depois pelo EAN exato", async () => {
    chamarApi.mockImplementation(async (caminho: string) => {
      if (caminho.startsWith("/registry/partners")) {
        return {
          ok: true,
          data: {
            items: [
              { id: "f1", document: "11.222.333/0001-81" },
              { id: "f2", document: "112223330001" },
            ],
          },
        };
      }
      if (caminho.startsWith("/purchases/suppliers/f1/codes")) {
        return { ok: true, data: { products: { "ALE-01": "p1" } } };
      }
      if (caminho.startsWith("/registry/products?code=789")) {
        // Um "quase igual" na resposta nao serve: so o exato.
        return {
          ok: true,
          data: {
            items: [
              { id: "p9", barcode: "78900000000001" },
              { id: "p2", barcode: "7890000000000" },
            ],
          },
        };
      }
      const id = caminho.split("/").pop();
      return {
        ok: true,
        data: {
          id,
          sku: id,
          barcode: null,
          name: `Produto ${id}`,
          unitCode: "UN",
          purchasePrice: null,
          costExtraPercent: null,
          costPrice: null,
          salePrice: null,
        },
      };
    });
    const r = await reconhecerNfe("11222333000181", [
      { codigo: "ALE-01", ean: null },
      { codigo: "X", ean: "7890000000000" },
      { codigo: "Y", ean: null },
    ]);
    expect(r.fornecedorId).toBe("f1");
    expect(r.produtos.map((p) => p?.id ?? null)).toEqual(["p1", "p2", null]);
  });

  it("busca: o código exato entra sozinho; sem acerto exato, pelo nome", async () => {
    chamarApi.mockImplementation(async (caminho: string) => {
      if (caminho.includes("code=vela")) return { ok: true, data: { items: [] } };
      if (caminho.includes("q=vela"))
        return { ok: true, data: { items: [{ id: "a" }, { id: "b" }] } };
      const id = caminho.split("/").pop();
      return {
        ok: true,
        data: {
          id,
          sku: id,
          barcode: null,
          name: id,
          unitCode: "UN",
          purchasePrice: null,
          costExtraPercent: null,
          costPrice: null,
          salePrice: null,
        },
      };
    });
    const r = await buscarProdutosDaNota("vela");
    expect(r.ok && r.produtos.map((p) => p.id)).toEqual(["a", "b"]);
    expect(await buscarProdutosDaNota("  ")).toEqual({
      ok: false,
      mensagem: expect.stringMatching(/Digite/),
    });
  });
});
