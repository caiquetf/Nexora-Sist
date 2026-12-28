import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ProdutoDaNota } from "./acoes";
import { NFE_EXEMPLO } from "./nfe.test";

const buscarProdutosDaNota = vi.fn();
const reconhecerNfe = vi.fn();
const lancarNota = vi.fn();
const incluirNaFila = vi.fn();
vi.mock("../../produtos/etiquetas/acoes", () => ({
  incluirNaFila: (...a: unknown[]) => incluirNaFila(...a),
}));

vi.mock("./acoes", () => ({
  buscarProdutosDaNota: (...a: unknown[]) => buscarProdutosDaNota(...a),
  reconhecerNfe: (...a: unknown[]) => reconhecerNfe(...a),
  lancarNota: (...a: unknown[]) => lancarNota(...a),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...resto }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...resto}>
      {children}
    </a>
  ),
}));

const { EntradaPorNota, paraAFila } = await import("./entrada");

const ALECRIM: ProdutoDaNota = {
  id: "p-ale",
  sku: "0000000014",
  barcode: "7891234567895",
  name: "Erva Alecrim",
  unitCode: "UN",
  purchasePrice: "2.50",
  costExtraPercent: null,
  costPrice: "2.50",
  salePrice: "5.00",
};
const VELA: ProdutoDaNota = {
  id: "p-vela",
  sku: "0000000020",
  barcode: null,
  name: "Vela 7 Dias Branca",
  unitCode: "UN",
  purchasePrice: null,
  costExtraPercent: "10",
  costPrice: null,
  salePrice: "25.00",
};

function montar(opcoes: boolean | { podeEtiquetar?: boolean } = true) {
  const podeMudarVenda = typeof opcoes === "boolean" ? opcoes : true;
  const podeEtiquetar = typeof opcoes === "boolean" ? false : Boolean(opcoes.podeEtiquetar);
  return render(
    <EntradaPorNota
      fornecedores={[{ id: "f-ervas", rotulo: "Ervas Pedro" }]}
      depositos={[{ id: "d-1", rotulo: "LOJA — Loja" }]}
      filiais={[{ id: "b-1", rotulo: "001 — Matriz" }]}
      hoje="2026-12-28"
      podeMudarVenda={podeMudarVenda}
      podeEtiquetar={podeEtiquetar}
    />,
  );
}

async function importarXml() {
  const arquivo = new File([NFE_EXEMPLO], "nota.xml", { type: "text/xml" });
  fireEvent.change(screen.getByLabelText("Arquivo XML da nota"), { target: { files: [arquivo] } });
  await screen.findByText(/Nota 4521 lida/);
}

describe("a entrada por nota", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("o XML preenche a nota; o que não foi reconhecido fica pendente", async () => {
    reconhecerNfe.mockResolvedValue({ fornecedorId: "f-ervas", produtos: [ALECRIM, null] });
    montar();
    await importarXml();

    expect(reconhecerNfe).toHaveBeenCalledWith("11222333000181", [
      { codigo: "ALE-01", ean: "7891234567895" },
      { codigo: "VEL-7", ean: null },
    ]);
    expect(screen.getByText(/2 itens, 1 reconhecidos, 1 para ligar/)).toBeInTheDocument();
    expect((screen.getByLabelText("Número da nota") as HTMLInputElement).value).toBe("4521");
    expect((screen.getByLabelText("Data") as HTMLInputElement).value).toBe("2026-12-22");
    expect((screen.getByLabelText("Fornecedor") as HTMLSelectElement).value).toBe("f-ervas");
    expect((screen.getByLabelText("Frete") as HTMLInputElement).value).toBe("5");
    expect((screen.getByLabelText("Outras despesas (IPI, ST)") as HTMLInputElement).value).toBe(
      "4",
    );

    const linha = screen.getByRole("row", { name: "Erva Alecrim" });
    expect((within(linha).getByLabelText(/Quantidade/) as HTMLInputElement).value).toBe("10");
    expect((within(linha).getByLabelText(/Preço unitário/) as HTMLInputElement).value).toBe("3");
    // Compra anterior e atual, lado a lado.
    expect(linha).toHaveTextContent("Anterior: 2,50");
    expect(linha).toHaveTextContent("Atual: 3,00");
    expect(screen.getByLabelText("Itens para ligar a um produto")).toHaveTextContent(
      "VELA 7 DIAS BRANCA",
    );
  });

  it("não confirma com item pendente; ligado, a linha guarda o código do fornecedor", async () => {
    reconhecerNfe.mockResolvedValue({ fornecedorId: "f-ervas", produtos: [ALECRIM, null] });
    lancarNota.mockResolvedValue({
      ok: true,
      orderId: "o-1",
      recebimento: "REC000001",
      avisos: [],
    });
    montar();
    await importarXml();

    fireEvent.click(screen.getByRole("button", { name: "Confirmar entrada" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Ligue cada item pendente/);
    expect(lancarNota).not.toHaveBeenCalled();

    buscarProdutosDaNota.mockResolvedValue({ ok: true, produtos: [VELA] });
    const campo = screen.getByLabelText("Produto da loja para VELA 7 DIAS BRANCA");
    fireEvent.change(campo, { target: { value: "vela" } });
    fireEvent.keyDown(campo, { key: "Enter" });
    await screen.findByRole("row", { name: "Vela 7 Dias Branca" });
    expect(screen.queryByLabelText("Itens para ligar a um produto")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirmar entrada" }));
    await screen.findByText("Entrada lançada.");
    const corpo = lancarNota.mock.calls[0]![0];
    expect(corpo).toMatchObject({
      supplierId: "f-ervas",
      invoiceNumber: "4521",
      invoiceSeries: "1",
      invoiceKey: "35261228877451000120550010000045211000045210",
      receivedAt: "2026-12-22",
      generatePayable: false,
    });
    expect(corpo.items).toEqual([
      // A venda nao mudou: nao vai, e quem so da entrada nao precisa da
      // permissao de editar produto.
      {
        productId: "p-ale",
        quantity: "10",
        unitPrice: "3",
        discount: "",
        supplierCode: "ALE-01",
        salePrice: "",
      },
      {
        productId: "p-vela",
        quantity: "2",
        unitPrice: "12.345679",
        discount: "1",
        supplierCode: "VEL-7",
        salePrice: "",
      },
    ]);
  });

  it("o markup muda a venda, e a venda muda o markup, sobre o custo novo", async () => {
    buscarProdutosDaNota.mockResolvedValue({ ok: true, produtos: [VELA] });
    lancarNota.mockResolvedValue({
      ok: true,
      orderId: "o-1",
      recebimento: "REC000002",
      avisos: [],
    });
    montar();
    const busca = screen.getByLabelText("Incluir item");
    fireEvent.change(busca, { target: { value: "0000000020" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    const linha = await screen.findByRole("row", { name: "Vela 7 Dias Branca" });

    fireEvent.change(within(linha).getByLabelText(/Preço unitário/), { target: { value: "10" } });
    // Custo = 10 + 10% de custo financeiro = 11; venda 25 = markup 127,27%.
    expect(linha).toHaveTextContent("Atual: 10,00 / 11,00");
    expect((within(linha).getByLabelText(/Markup/) as HTMLInputElement).value).toBe("127.27");

    fireEvent.change(within(linha).getByLabelText(/Markup/), { target: { value: "100" } });
    expect((within(linha).getByLabelText(/Preço de venda/) as HTMLInputElement).value).toBe(
      "22.00",
    );

    fireEvent.change(screen.getByLabelText("Número da nota"), { target: { value: "77" } });
    fireEvent.change(screen.getByLabelText("Fornecedor"), { target: { value: "f-ervas" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar entrada" }));
    await waitFor(() => expect(lancarNota).toHaveBeenCalled());
    expect(lancarNota.mock.calls[0]![0].items[0].salePrice).toBe("22.00");
    expect(lancarNota.mock.calls[0]![0].receivedAt).toBe("2026-12-28");
  });

  it("sem permissão de editar produto, a venda e o markup ficam travados", async () => {
    buscarProdutosDaNota.mockResolvedValue({ ok: true, produtos: [VELA] });
    montar(false);
    const busca = screen.getByLabelText("Incluir item");
    fireEvent.change(busca, { target: { value: "vela" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    const linha = await screen.findByRole("row", { name: "Vela 7 Dias Branca" });
    expect(within(linha).getByLabelText(/Preço de venda/)).toBeDisabled();
    expect(within(linha).getByLabelText(/Markup/)).toBeDisabled();
  });

  it("totais: peças, produtos e nota com frete e desconto", async () => {
    reconhecerNfe.mockResolvedValue({ fornecedorId: "f-ervas", produtos: [ALECRIM, VELA] });
    montar();
    await importarXml();
    const totais = screen.getByLabelText("Totais da nota");
    expect(totais).toHaveTextContent("12");
    expect(totais).toHaveTextContent("53,69");
    // 53,69 (ja com o desconto do item) + 5 de frete + 4 de outras.
    expect(totais).toHaveTextContent("62,69");
  });

  it("a recusa da API aparece com o motivo", async () => {
    reconhecerNfe.mockResolvedValue({ fornecedorId: "f-ervas", produtos: [ALECRIM, VELA] });
    lancarNota.mockResolvedValue({
      ok: false,
      mensagem: "A NF 4521/1 deste fornecedor já foi lançada (recebimento REC000001).",
    });
    montar();
    await importarXml();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar entrada" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/já foi lançada/);
  });

  it("arquivo que não é NF-e é recusado com uma frase", async () => {
    montar();
    const arquivo = new File(["<pedido/>"], "x.xml", { type: "text/xml" });
    fireEvent.change(screen.getByLabelText("Arquivo XML da nota"), {
      target: { files: [arquivo] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/não é uma NF-e/);
    expect(reconhecerNfe).not.toHaveBeenCalled();
  });

  it("conta a pagar com prazo, despesas, filial e depósito vão no corpo; depois, outra nota começa limpa", async () => {
    buscarProdutosDaNota.mockResolvedValue({ ok: true, produtos: [ALECRIM] });
    lancarNota.mockResolvedValue({
      ok: true,
      orderId: "o-9",
      recebimento: "REC000009",
      avisos: ["Os códigos do fornecedor não foram guardados para a próxima nota."],
    });
    render(
      <EntradaPorNota
        fornecedores={[{ id: "f-ervas", rotulo: "Ervas Pedro" }]}
        depositos={[
          { id: "d-1", rotulo: "LOJA — Loja" },
          { id: "d-2", rotulo: "EST — Estoque" },
        ]}
        filiais={[
          { id: "b-1", rotulo: "001 — Matriz" },
          { id: "b-2", rotulo: "002 — Filial" },
        ]}
        hoje="2026-12-28"
        podeMudarVenda
      />,
    );
    fireEvent.change(screen.getByLabelText("Fornecedor"), { target: { value: "f-ervas" } });
    fireEvent.change(screen.getByLabelText("Número da nota"), { target: { value: "88" } });
    fireEvent.change(screen.getByLabelText("Série"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Data"), { target: { value: "2026-12-20" } });
    fireEvent.change(screen.getByLabelText("Filial"), { target: { value: "b-2" } });
    fireEvent.change(screen.getByLabelText("Depósito"), { target: { value: "d-2" } });
    fireEvent.change(screen.getByLabelText("Frete"), { target: { value: "3,50" } });
    fireEvent.change(screen.getByLabelText("Desconto da nota"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Observações"), { target: { value: "caixa amassada" } });
    fireEvent.click(screen.getByLabelText("Lançar no contas a pagar"));
    fireEvent.change(screen.getByLabelText("Prazo (dias)"), { target: { value: "30/60" } });

    const busca = screen.getByLabelText("Incluir item");
    fireEvent.change(busca, { target: { value: "alecrim" } });
    fireEvent.click(screen.getByRole("button", { name: "Procurar" }));
    const linha = await screen.findByRole("row", { name: "Erva Alecrim" });
    fireEvent.change(within(linha).getByLabelText(/Quantidade/), { target: { value: "4" } });
    fireEvent.change(within(linha).getByLabelText(/Desconto/), { target: { value: "2" } });
    // O preco de compra que vai para a ficha e o liquido: (4 x 2,50 - 2) / 4.
    expect(linha).toHaveTextContent("Atual: 2,00");

    fireEvent.click(screen.getByRole("button", { name: "Confirmar entrada" }));
    await screen.findByText("Entrada lançada.");
    expect(lancarNota.mock.calls[0]![0]).toMatchObject({
      branchId: "b-2",
      warehouseId: "d-2",
      invoiceSeries: "2",
      receivedAt: "2026-12-20",
      freight: "3.50",
      discount: "1",
      notes: "caixa amassada",
      generatePayable: true,
      paymentTerms: "30/60",
    });
    // O que entrou pela metade aparece, e nao some.
    expect(screen.getByRole("alert")).toHaveTextContent(/códigos do fornecedor/);
    expect(screen.getByRole("link", { name: "Ver a compra" })).toHaveAttribute(
      "href",
      "/compras/o-9",
    );

    fireEvent.click(screen.getByRole("button", { name: "Lançar outra nota" }));
    expect((screen.getByLabelText("Número da nota") as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/Nenhum item ainda/)).toBeInTheDocument();
  });

  it("remover a linha tira o item; busca sem resultado diz o que procurou", async () => {
    buscarProdutosDaNota.mockResolvedValueOnce({ ok: true, produtos: [ALECRIM, VELA] });
    montar();
    const busca = screen.getByLabelText("Incluir item");
    fireEvent.change(busca, { target: { value: "e" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    // Mais de um: a lista aparece, e quem lanca escolhe.
    const lista = await screen.findByRole("list", { name: "Produtos encontrados" });
    fireEvent.click(within(lista).getByRole("button", { name: /Vela 7 Dias/ }));
    const linha = await screen.findByRole("row", { name: "Vela 7 Dias Branca" });
    fireEvent.click(within(linha).getByRole("button", { name: "Remover Vela 7 Dias Branca" }));
    expect(screen.queryByRole("row", { name: "Vela 7 Dias Branca" })).not.toBeInTheDocument();

    buscarProdutosDaNota.mockResolvedValueOnce({ ok: true, produtos: [] });
    fireEvent.change(busca, { target: { value: "inexistente" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    expect(await screen.findByText('Nenhum produto com "inexistente".')).toBeInTheDocument();

    buscarProdutosDaNota.mockResolvedValueOnce({ ok: false, mensagem: "Digite o código." });
    fireEvent.keyDown(busca, { key: "Enter" });
    expect(await screen.findByText("Digite o código.")).toBeInTheDocument();
  });

  it("não confirma sem fornecedor nem sem itens", async () => {
    montar();
    fireEvent.change(screen.getByLabelText("Número da nota"), { target: { value: "1" } });
    fireEvent.submit(screen.getByRole("button", { name: "Confirmar entrada" }).closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Escolha o fornecedor.");
    fireEvent.change(screen.getByLabelText("Fornecedor"), { target: { value: "f-ervas" } });
    fireEvent.submit(screen.getByRole("button", { name: "Confirmar entrada" }).closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Inclua ao menos um item.");
    expect(lancarNota).not.toHaveBeenCalled();
  });

  it("fornecedor que não está na lista entra pelo CNPJ da nota; sem achar, avisa", async () => {
    reconhecerNfe.mockResolvedValueOnce({ fornecedorId: "f-novo", produtos: [ALECRIM, VELA] });
    montar();
    await importarXml();
    expect(screen.getByRole("option", { name: "ERVAS PEDRO" })).toBeInTheDocument();
    expect((screen.getByLabelText("Fornecedor") as HTMLSelectElement).value).toBe("f-novo");
    cleanup();

    reconhecerNfe.mockResolvedValueOnce({ fornecedorId: null, produtos: [ALECRIM, VELA] });
    montar();
    await importarXml();
    expect(screen.getByText(/fornecedor não foi encontrado pelo CNPJ/)).toBeInTheDocument();
  });

  it("depois da entrada, manda os itens para a fila de etiquetas, uma por unidade", async () => {
    buscarProdutosDaNota.mockResolvedValue({ ok: true, produtos: [ALECRIM] });
    lancarNota.mockResolvedValue({ ok: true, orderId: "o-1", recebimento: "REC1", avisos: [] });
    incluirNaFila.mockResolvedValue({ ok: true, itens: [] });
    montar({ podeEtiquetar: true });
    fireEvent.change(screen.getByLabelText("Fornecedor"), { target: { value: "f-ervas" } });
    fireEvent.change(screen.getByLabelText("Número da nota"), { target: { value: "9" } });
    const busca = screen.getByLabelText("Incluir item");
    fireEvent.change(busca, { target: { value: "alecrim" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    const linha = await screen.findByRole("row", { name: "Erva Alecrim" });
    fireEvent.change(within(linha).getByLabelText(/Quantidade/), { target: { value: "2,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar entrada" }));
    await screen.findByText("Entrada lançada.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Mandar para etiquetas" }));
    });
    // 2,5 unidades pedem 3 etiquetas: o rolo inteiro precisa de uma.
    expect(incluirNaFila).toHaveBeenCalledWith([
      { productId: ALECRIM.id, quantity: 3, model: "produto" },
    ]);
    expect(screen.getByText(/3 etiquetas na fila/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir para Etiquetas" })).toHaveAttribute(
      "href",
      "/produtos/etiquetas",
    );
    expect(screen.queryByRole("button", { name: "Mandar para etiquetas" })).not.toBeInTheDocument();
  });

  it("sem permissão de produto, o botão das etiquetas não aparece; quantidade inválida fica de fora", async () => {
    buscarProdutosDaNota.mockResolvedValue({ ok: true, produtos: [ALECRIM] });
    lancarNota.mockResolvedValue({ ok: true, orderId: "o-1", recebimento: "REC1", avisos: [] });
    montar();
    fireEvent.change(screen.getByLabelText("Fornecedor"), { target: { value: "f-ervas" } });
    fireEvent.change(screen.getByLabelText("Número da nota"), { target: { value: "9" } });
    const busca = screen.getByLabelText("Incluir item");
    fireEvent.change(busca, { target: { value: "alecrim" } });
    fireEvent.keyDown(busca, { key: "Enter" });
    await screen.findByRole("row", { name: "Erva Alecrim" });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar entrada" }));
    await screen.findByText("Entrada lançada.");
    expect(screen.queryByRole("button", { name: "Mandar para etiquetas" })).not.toBeInTheDocument();

    expect(
      paraAFila([
        { produto: ALECRIM, quantidade: "0" },
        { produto: ALECRIM, quantidade: "abc" },
        { produto: ALECRIM, quantidade: "5000" },
      ]),
    ).toEqual([{ productId: ALECRIM.id, quantity: 999, model: "produto" }]);
  });
});
