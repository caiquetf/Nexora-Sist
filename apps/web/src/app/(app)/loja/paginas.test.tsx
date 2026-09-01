import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { Sessao } from "../../../lib/sessao-servidor";

/**
 * As paginas de servidor da Loja.
 *
 * Sao elas que decidem o que a tela oferece e o que ela esconde. Nao protegem
 * nada - o guard de cada rota da API e quem recusa -, mas oferecer o que a API
 * vai negar deixa a pessoa clicando em algo que nunca funciona.
 *
 * A pagina da fila carrega um aviso que nenhuma outra tela deste sistema
 * precisa: pedido em `recebido` SEGURA ESTOQUE. Um pedido esquecido nao e so um
 * cliente sem resposta - e a loja parando de anunciar mercadoria que esta na
 * prateleira.
 */

const chamarApi = vi.fn();
const sessaoAtual = vi.fn();
const naoEncontrado = vi.fn(() => {
  throw new Error("notFound");
});

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("../../../lib/sessao-servidor", () => ({
  exigirSessao: () => sessaoAtual(),
  pode: (sessao: Sessao, chave: string) => sessao.permissions.includes(chave),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => naoEncontrado(),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/loja",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { default: LojaPage } = await import("./page");
const { default: PedidoPage } = await import("./[orderId]/page");
const { default: CanaisPage } = await import("./canais/page");

afterEach(cleanup);

const sessao = (permissions: readonly string[]): Sessao => ({
  userId: "u1",
  email: "ana@exemplo.com.br",
  companyId: "c1",
  branchId: null,
  role: "admin",
  branches: [{ id: "b1", code: "001", name: "Matriz" }],
  permissions: [...permissions],
});

const TODAS = [
  "ecommerce.order.manage",
  "ecommerce.channel.view",
  "ecommerce.channel.manage",
  "ecommerce.publication.manage",
];

const PEDIDO = {
  id: "p1",
  channelId: "c1",
  branchId: "b1",
  externalId: "ML-9988",
  externalNumber: "9988",
  status: "recebido",
  customerName: "Maria Oliveira",
  customerDocument: "39053344705",
  customerEmail: "maria@exemplo.com.br",
  customerPhone: null,
  shippingAddress: "Rua A, 100",
  shippingCity: "Curitiba",
  shippingState: "PR",
  shippingZip: "80000-000",
  itemsTotal: "179.900000",
  freight: "10.000000",
  discount: "0",
  total: "189.900000",
  channelTotal: "189.900000",
  divergent: false,
  saleId: null,
  acceptedAt: null,
  refusalReason: null,
  refusalNote: null,
  placedAt: "2026-03-10T12:00:00.000Z",
  items: [
    {
      id: "i1",
      productId: "prod-1",
      description: "Camiseta",
      unitCode: "UN",
      quantity: "1.000000",
      unitPrice: "179.900000",
      discount: "0",
      total: "179.900000",
    },
  ],
};

beforeEach(() => {
  chamarApi.mockReset();
  sessaoAtual.mockReset();
  naoEncontrado.mockClear();
  sessaoAtual.mockResolvedValue(sessao(TODAS));
});

/** Responde por rota, para que cada caso diga so o que lhe interessa. */
function responder(mapa: Record<string, unknown>) {
  chamarApi.mockImplementation(async (rota: string) => {
    for (const [prefixo, resposta] of Object.entries(mapa)) {
      if (rota.startsWith(prefixo)) return resposta;
    }
    return { ok: true, data: { items: [] } };
  });
}

describe("a fila de pedidos", () => {
  /**
   * O AVISO QUE A LISTA SOZINHA NAO DA.
   *
   * Sem ele, um pedido esquecido parece inofensivo - e ele esta tirando
   * mercadoria da vitrine sem virar venda.
   */
  it("avisa que os pedidos parados estao segurando estoque", async () => {
    responder({
      "/loja/orders": { ok: true, data: [{ ...PEDIDO, status: "recebido" }] },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
    });
    render(await LojaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/aguarda decisão/i)).toBeTruthy();
    expect(screen.getByText(/sai da vitrine/i)).toBeTruthy();
  });

  it("nao avisa quando nao ha pedido parado", async () => {
    responder({
      "/loja/orders": { ok: true, data: [{ ...PEDIDO, status: "aceito", saleId: "v1" }] },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
    });
    render(await LojaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByText(/aguarda decisão/i)).toBeNull();
  });

  it("conta os pedidos parados no plural", async () => {
    responder({
      "/loja/orders": {
        ok: true,
        data: [PEDIDO, { ...PEDIDO, id: "p2", externalId: "ML-2" }],
      },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
    });
    render(await LojaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/2 pedidos aguardam/i)).toBeTruthy();
  });

  it("o filtro de situacao vai na consulta, e nao e aplicado aqui", async () => {
    responder({
      "/loja/orders": { ok: true, data: [] },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
    });
    render(await LojaPage({ searchParams: Promise.resolve({ status: "recebido" }) }));
    expect(chamarApi).toHaveBeenCalledWith("/loja/orders?status=recebido");
  });

  it("modulo desligado explica onde religar, em vez de mostrar lista vazia", async () => {
    responder({
      "/loja/orders": {
        ok: false,
        error: { code: "MODULE_NOT_ACTIVE", message: "x", details: [], traceId: "t" },
      },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
    });
    render(await LojaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/não está ativo/i)).toBeTruthy();
  });

  it("sem permissao de canais, nao oferece o atalho para eles", async () => {
    sessaoAtual.mockResolvedValue(sessao(["ecommerce.order.manage"]));
    responder({
      "/loja/orders": { ok: true, data: [] },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
    });
    render(await LojaPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByText(/canais e anúncios/i)).toBeNull();
  });
});

describe("a ficha do pedido", () => {
  it("mostra os itens e o total", async () => {
    responder({
      "/loja/orders/p1": { ok: true, data: PEDIDO },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
      "/partners": { ok: true, data: { items: [{ id: "cli-1", legalName: "Maria Oliveira" }] } },
    });
    render(await PedidoPage({ params: Promise.resolve({ orderId: "p1" }) }));
    expect(screen.getByText("Camiseta")).toBeTruthy();
    expect(screen.getAllByText(/189,90/).length).toBeGreaterThan(0);
  });

  /**
   * A divergencia nao derruba o pedido de proposito - derrubar faria a loja
   * perder venda boa por um centavo de arredondamento do marketplace. Mas
   * alguem precisa olhar, e precisa saber O QUE olhar: os dois numeros.
   */
  it("a divergencia mostra os DOIS totais, e nao so um selo", async () => {
    responder({
      "/loja/orders/p1": {
        ok: true,
        data: { ...PEDIDO, divergent: true, channelTotal: "199.900000" },
      },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
      "/partners": { ok: true, data: { items: [] } },
    });
    render(await PedidoPage({ params: Promise.resolve({ orderId: "p1" }) }));
    expect(screen.getAllByText(/199,90/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/189,90/).length).toBeGreaterThan(0);
  });

  /**
   * Os dados do comprador vieram do CANAL, e nao do cadastro. Dizer isso evita
   * que alguem os trate como cadastro conferido.
   */
  it("marca que os dados do comprador vieram do canal", async () => {
    responder({
      "/loja/orders/p1": { ok: true, data: PEDIDO },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
      "/partners": { ok: true, data: { items: [] } },
    });
    render(await PedidoPage({ params: Promise.resolve({ orderId: "p1" }) }));
    expect(screen.getByText(/informado pelo canal/i)).toBeTruthy();
  });

  it("o pedido aceito oferece o caminho para a venda que ele gerou", async () => {
    responder({
      "/loja/orders/p1": {
        ok: true,
        data: { ...PEDIDO, status: "aceito", saleId: "v1", acceptedAt: "2026-03-10T13:00:00Z" },
      },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
      "/partners": { ok: true, data: { items: [] } },
    });
    render(await PedidoPage({ params: Promise.resolve({ orderId: "p1" }) }));
    expect(screen.getByText(/ver a venda/i)).toBeTruthy();
  });

  it("pedido inexistente vira 404, e nao tela de erro generica", async () => {
    responder({
      "/loja/orders/p1": {
        ok: false,
        error: { code: "NOT_FOUND", message: "x", details: [], traceId: "t" },
      },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
      "/partners": { ok: true, data: { items: [] } },
    });
    await expect(PedidoPage({ params: Promise.resolve({ orderId: "p1" }) })).rejects.toThrow(
      "notFound",
    );
    expect(naoEncontrado).toHaveBeenCalled();
  });

  /**
   * A lista de clientes vem de uma JANELA. Quando ela falha, a ficha continua
   * abrindo - o pedido precisa ser lido mesmo sem poder ser aceito agora.
   */
  it("a ficha abre mesmo se a lista de clientes falhar", async () => {
    responder({
      "/loja/orders/p1": { ok: true, data: PEDIDO },
      "/companies/current": { ok: true, data: { baseCurrency: "BRL" } },
      "/partners": {
        ok: false,
        error: { code: "PERMISSION_DENIED", message: "x", details: [], traceId: "t" },
      },
    });
    render(await PedidoPage({ params: Promise.resolve({ orderId: "p1" }) }));
    expect(screen.getByText("Camiseta")).toBeTruthy();
  });
});

describe("a tela de canais", () => {
  const CANAL = {
    id: "c1",
    code: "LOJA",
    name: "Loja própria",
    kind: "storefront",
    publicKey: "loja-acme",
    credentialRef: null,
    safetyStock: "1.000000",
    isActive: true,
    warehouseId: "w1",
    branchId: "b1",
  };

  it("mostra o endereco da vitrine, que nao e segredo", async () => {
    responder({ "/loja/channels": { ok: true, data: [CANAL] } });
    render(await CanaisPage());
    expect(screen.getByText(/\/vitrine\/loja-acme/)).toBeTruthy();
  });

  it("canal sem chave publica diz que nao tem vitrine aberta", async () => {
    responder({ "/loja/channels": { ok: true, data: [{ ...CANAL, publicKey: null }] } });
    render(await CanaisPage());
    expect(screen.getByText(/não tem vitrine aberta/i)).toBeTruthy();
  });

  /**
   * A CREDENCIAL NUNCA APARECE porque ela nunca foi gravada: o campo guarda o
   * NOME da variavel de ambiente. Este caso existe para reprovar no dia em que
   * alguem trocar o campo pelo valor.
   */
  it("mostra o NOME da variavel de ambiente, e diz que o valor nao fica no banco", async () => {
    responder({
      "/loja/channels": {
        ok: true,
        data: [{ ...CANAL, kind: "marketplace", credentialRef: "NEXORA_CANAL_ML_TOKEN" }],
      },
    });
    render(await CanaisPage());
    expect(screen.getByText("NEXORA_CANAL_ML_TOKEN")).toBeTruthy();
    expect(screen.getByText(/não fica guardado no banco/i)).toBeTruthy();
  });

  it("canal desligado aparece marcado", async () => {
    responder({ "/loja/channels": { ok: true, data: [{ ...CANAL, isActive: false }] } });
    render(await CanaisPage());
    expect(screen.getByText("desligado")).toBeTruthy();
  });

  it("sem canal, explica o que um canal e", async () => {
    responder({ "/loja/channels": { ok: true, data: [] } });
    render(await CanaisPage());
    expect(screen.getByText(/onde a loja vende/i)).toBeTruthy();
  });

  /**
   * O ESTADO HONESTO DA INTEGRACAO. Esconde-lo faria alguem cadastrar um canal
   * de marketplace e esperar que ele publicasse sozinho.
   */
  it("diz que nenhum adaptador de marketplace esta instalado", async () => {
    responder({ "/loja/channels": { ok: true, data: [CANAL] } });
    render(await CanaisPage());
    expect(screen.getByText(/nenhum adaptador está instalado/i)).toBeTruthy();
  });

  it("modulo nao contratado e assunto comercial", async () => {
    responder({
      "/loja/channels": {
        ok: false,
        error: { code: "MODULE_NOT_LICENSED", message: "x", details: [], traceId: "t" },
      },
    });
    render(await CanaisPage());
    expect(screen.getByText(/não está contratado/i)).toBeTruthy();
  });
});
