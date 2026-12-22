import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * Telas do PDV.
 *
 * O que estes casos protegem nao e o desenho: e o que a tela PROMETE. Tres
 * promessas, e as tres custam dinheiro quando quebram:
 *
 *   1. O total da tela e PREVIA. A conta que vale e a da API, e a tela precisa
 *      dizer isso - senao alguem confere o numero errado com o cliente.
 *   2. Troco so sai do dinheiro. Um troco calculado sobre o cartao seria uma
 *      sangria silenciosa que nao aparece em movimento nenhum.
 *   3. A diferenca do turno aberto e VAZIA, e nao zero. Zero significa "bateu",
 *      e um turno que ninguem contou nao bateu coisa nenhuma.
 */

const chamarApi = vi.fn();
const revalidatePath = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/pdv",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  redirect: vi.fn(),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const { Balcao } = await import("./balcao");
const { FormularioDeFechamento } = await import("./gaveta");
const {
  fecharCupom,
  definirConsumidorPadrao,
  prepararCaixa,
  guardarEmEspera,
  listarEmEspera,
  retomarEmEspera,
} = await import("./acoes");
import { descontoDaLinhaEmCentavos, type ProdutoNoBalcao, type SessaoDetalhe } from "./tipos";
import type { VendaEmEspera } from "./acoes";
import type { AcoesDeEspera, GuardarEmEspera } from "./espera";
import { MonitorDoTurno } from "./monitor";

const AGUA: ProdutoNoBalcao = {
  id: "01a0-agua",
  sku: "AGUA-500",
  name: "Água 500ml",
  unitCode: "UN",
  casasDaUnidade: 0,
  salePrice: "3.50",
};

const BANANA: ProdutoNoBalcao = {
  id: "01a0-banana",
  sku: "KG-BANANA",
  name: "Banana",
  unitCode: "KG",
  casasDaUnidade: 3,
  salePrice: "6.00",
};

function catalogoDublê(produtos: readonly ProdutoNoBalcao[]) {
  return async (codigo: string) => {
    const achado = produtos.find((p) => p.sku.toUpperCase() === codigo.trim().toUpperCase());
    return achado
      ? ({ ok: true, produto: achado } as const)
      : ({ ok: false, mensagem: `Nenhum produto com o código "${codigo}".` } as const);
  };
}

function sessao(parcial: Partial<SessaoDetalhe> = {}): SessaoDetalhe {
  return {
    id: "01a0-sessao",
    number: "CX000001",
    terminalId: "01a0-terminal",
    terminalName: "Caixa 1",
    status: "open",
    openedAt: "2026-08-25T12:00:00.000Z",
    closedAt: null,
    openingAmount: "100.000000",
    differenceAmount: null,
    branchId: "01a0-matriz",
    openedBy: "01a0-usuario",
    closedBy: null,
    differenceReason: null,
    notes: null,
    movimentos: [],
    pagamentos: [],
    conferencia: {
      abertura: "100.000000",
      vendasEmEspecie: "0.000000",
      vendasEletronicas: "0.000000",
      suprimentos: "0.000000",
      sangrias: "0.000000",
      trocos: "0.000000",
      esperado: "100.000000",
      contado: null,
      diferenca: null,
    },
    ...parcial,
  };
}

afterEach(() => {
  cleanup();
  chamarApi.mockReset();
  revalidatePath.mockReset();
});

describe("frente de caixa", () => {
  it("bipar o mesmo código soma na linha, em vez de criar outra", async () => {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={vi.fn()}
      />,
    );

    const campo = screen.getByLabelText(/Código de barras/i);
    await usuario.type(campo, "AGUA-500{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeInTheDocument(),
    );
    await usuario.type(campo, "AGUA-500{Enter}");

    // Uma linha, quantidade 2 - e nao duas linhas de 1: um cupom com tres
    // linhas iguais e mais dificil de conferir com o cliente na frente.
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Água 500ml")).toHaveValue("2"));
    // Uma linha na lista; o nome aparece tambem na faixa do ultimo produto.
    const itens = screen.getByRole("region", { name: "Itens da venda" });
    expect(within(itens).getAllByText("Água 500ml")).toHaveLength(1);
  });

  it("o código que não existe vira recusa, e não linha em branco", async () => {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={vi.fn()}
      />,
    );

    await usuario.type(screen.getByLabelText(/Código de barras/i), "NAO-EXISTE{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/Nenhum produto com o código/),
    );
    expect(screen.getByText(/Bipe o primeiro produto/)).toBeInTheDocument();
  });

  it("unidade fracionável começa sem quantidade: o operador pesa e digita", async () => {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([BANANA])}
        fecharCupom={vi.fn()}
      />,
    );

    await usuario.type(screen.getByLabelText(/Código de barras/i), "KG-BANANA{Enter}");
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Banana")).toBeInTheDocument());
    // Sugerir "1" num produto vendido por quilo faria o cupom fechar com um
    // quilo de banana sempre que o operador esquecesse de pesar.
    expect(screen.getByLabelText("Quantidade de Banana")).toHaveValue("");
  });

  it("o troco só sai do dinheiro: cartão não devolve troco", async () => {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={vi.fn()}
      />,
    );

    await usuario.type(screen.getByLabelText(/Código de barras/i), "AGUA-500{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeInTheDocument(),
    );

    await usuario.click(screen.getByRole("button", { name: /Receber/i }));
    const valor = await screen.findByLabelText("Valor pago");
    await usuario.clear(valor);
    await usuario.type(valor, "10.00");
    await usuario.selectOptions(screen.getByRole("combobox"), "credit");

    // Pagou 10 no cartao numa venda de 3,50. Nao ha troco: aceita-lo aqui
    // tiraria 6,50 da gaveta sem movimento nenhum que explicasse.
    const troco = screen.getByText("Troco").parentElement;
    expect(troco).toHaveTextContent("R$ 0,00");
  });

  it("diz que o total é prévia, e que a conta que vale é a do servidor", () => {
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={vi.fn()}
      />,
    );
    expect(screen.getByText(/prévia/i)).toHaveTextContent(
      /o total que vale é o que o servidor calcula/,
    );
  });

  it("não finaliza enquanto FALTA pagar", async () => {
    const usuario = userEvent.setup();
    const fechar = vi.fn();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={fechar}
      />,
    );

    await usuario.type(screen.getByLabelText(/Código de barras/i), "AGUA-500{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeInTheDocument(),
    );
    await usuario.click(screen.getByRole("button", { name: /Receber/i }));

    const valor = await screen.findByLabelText("Valor pago");
    await usuario.clear(valor);
    await usuario.type(valor, "1.00");

    // O servidor confere o pagamento contra o total real antes de gravar, e
    // recusa. O que a tela evita e o operador esperar por essa recusa.
    expect(screen.getByRole("button", { name: /Pagamento incompleto/i })).toBeDisabled();
    expect(fechar).not.toHaveBeenCalled();

    await usuario.clear(valor);
    await usuario.type(valor, "5.00");
    expect(screen.getByRole("button", { name: /Finalizar venda/i })).toBeEnabled();
  });

  it("quantidade com vírgula não vira NaN na tela", async () => {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([BANANA])}
        fecharCupom={vi.fn()}
      />,
    );

    await usuario.type(screen.getByLabelText(/Código de barras/i), "KG-BANANA{Enter}");
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Banana")).toBeInTheDocument());
    await usuario.type(screen.getByLabelText("Quantidade de Banana"), "1,5");

    // `Number("1,5")` e `NaN`, e `NaN` contamina o total, a falta e o troco de
    // uma vez: a tela mostraria "NaN" nos tres e preencheria a primeira forma
    // de pagamento com ele.
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: /Receber/i }));
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(/NaN/)).toBeNull();
  });

  it("não finaliza sem item nem sem pagamento", () => {
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={vi.fn()}
      />,
    );
    // Sem item, nem a janela de receber abre - e nao ha como finalizar.
    expect(screen.getByRole("button", { name: /Receber/i })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Finalizar venda/i })).toBeNull();
  });

  it("o cupom da venda registrada mostra o troco que a API calculou", async () => {
    const usuario = userEvent.setup();
    const fechar = vi.fn().mockResolvedValue({
      ok: true,
      cupom: {
        saleId: "01a0-venda",
        numero: "PED-000001",
        total: "3.500000",
        troco: "6.500000",
        items: [
          {
            description: "Água 500ml",
            unitCode: "UN",
            quantity: "1.000000",
            unitPrice: "3.500000",
            total: "3.500000",
          },
        ],
        pagamentos: [{ method: "cash", amount: "10.00" }],
      },
    });

    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={fechar}
      />,
    );

    await usuario.type(screen.getByLabelText(/Código de barras/i), "AGUA-500{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeInTheDocument(),
    );
    // F2 abre o Receber ja com o total na primeira forma: o operador so confirma.
    await usuario.keyboard("{F2}");
    expect(await screen.findByRole("dialog", { name: "Receber" })).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: /Finalizar venda/i }));

    const cupom = await screen.findByRole("region", { name: /Venda PED-000001/i });
    // A venda registrada fecha a janela e devolve o caixa livre.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(cupom).toHaveTextContent("R$ 6,50");
    // O cupom sai do que a API devolveu: os itens do cupom vem de la, e nao do
    // estado que a tela mantinha.
    expect(fechar).toHaveBeenCalledWith("01a0-sessao", {
      items: [{ codigo: "AGUA-500", quantity: "1" }],
      payments: [{ method: "cash", amount: "3.50" }],
    });
  });
});

describe("fechamento do turno", () => {
  it("mostra o esperado e explica que cartão e pix não passam pela gaveta", () => {
    render(<FormularioDeFechamento sessao={sessao()} moeda="BRL" acao={vi.fn()} />);
    expect(screen.getByText(/R\$ 100,00/)).toBeInTheDocument();
    expect(screen.getByText(/não entram/i)).toBeInTheDocument();
  });
});

describe("as ações falam com a API que existe", () => {
  it("o cupom vai pelo CÓDIGO, e não pelo id que a tela resolveu", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { numero: "PED-1" } });
    await fecharCupom("01a0-sessao", {
      items: [{ codigo: "AGUA-500", quantity: "2" }],
      payments: [{ method: "cash", amount: "7.00" }],
    });

    const [rota, opcoes] = chamarApi.mock.calls[0] as [string, { body: unknown }];
    expect(rota).toBe("/pos/sessions/01a0-sessao/sales");
    // Quem decide qual produto sai e o servidor, com a mesma consulta exata da
    // previa. Mandar o id abriria a porta para um id trocado no caminho.
    expect(opcoes.body).toEqual({
      items: [{ codigo: "AGUA-500", quantity: "2" }],
      payments: [{ method: "cash", amount: "7.00" }],
    });
  });

  it("o cupom vazio é recusado antes de sair da tela", async () => {
    const estado = await fecharCupom("01a0-sessao", { items: [], payments: [] });
    expect(estado).toMatchObject({ ok: false });
    expect(chamarApi).not.toHaveBeenCalled();
  });

  it("consumidor padrão em branco APAGA a preferência", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("defaultCustomerId", "");
    await definirConsumidorPadrao({ ok: false }, dados);

    const [, opcoes] = chamarApi.mock.calls[0] as [string, { body: unknown }];
    // `null` explicito, e nao campo omitido: uma empresa que passa a
    // identificar todo cliente precisa conseguir desligar o padrao.
    expect(opcoes.body).toEqual({ defaultCustomerId: null });
  });
});

/**
 * A lista de formas em espécie NÃO pode divergir da do módulo.
 *
 * A tela repete a lista porque `@nexora/module-pos/contracts` arrasta o kernel
 * — e com ele o binário nativo do argon2 — para o bundle do navegador. Repetir
 * sem rede seria o defeito que o comentário do domínio existe para evitar: uma
 * forma nova faria as duas divergirem, e a divergência apareceria como caixa
 * que não fecha, sem erro nenhum.
 *
 * Este caso roda em Node, onde importar o módulo é inofensivo, e é a rede.
 */
describe("a tela concorda com o domínio", () => {
  it("as formas em espécie são exatamente as do módulo", async () => {
    const modulo = await import("@nexora/module-pos/contracts");
    const { FORMAS_EM_ESPECIE: naTela } = await import("./tipos");
    expect([...naTela].sort()).toEqual([...modulo.FORMAS_EM_ESPECIE].sort());
  });

  it("toda forma de pagamento do módulo tem rótulo na tela", async () => {
    const modulo = await import("@nexora/module-pos/contracts");
    const { ROTULO_DA_FORMA } = await import("./tipos");
    // Sem isto, uma forma nova apareceria no `<select>` com o valor cru -
    // "voucher" em vez de "Vale" - e ninguem repararia ate o balcao.
    for (const forma of modulo.FORMAS_DE_PAGAMENTO) {
      expect(ROTULO_DA_FORMA[forma], `falta rótulo para "${forma}"`).toBeTruthy();
    }
  });
});

describe("as teclas e as janelas do caixa", () => {
  function montarCaixa() {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA, BANANA])}
        fecharCupom={vi.fn()}
        gaveta={<p>formulario da gaveta</p>}
        fechamento={<p>formulario do fechamento</p>}
      />,
    );
    return usuario;
  }

  it("a faixa mostra o ultimo produto bipado e o total", async () => {
    const usuario = montarCaixa();
    const faixa = screen.getByRole("region", { name: "Último produto e total" });
    expect(faixa).toHaveTextContent("Caixa livre");
    await usuario.type(screen.getByLabelText(/Código de barras/i), "AGUA-500{Enter}");
    await waitFor(() => expect(faixa).toHaveTextContent("Água 500ml"));
    await usuario.type(screen.getByLabelText(/Código de barras/i), "AGUA-500{Enter}");
    await waitFor(() => expect(screen.getByLabelText("Total da compra")).toHaveTextContent("7,00"));
  });

  it("F3 pede confirmacao e cancela a venda inteira, sem registrar nada", async () => {
    const usuario = montarCaixa();
    await usuario.type(screen.getByLabelText(/Código de barras/i), "AGUA-500{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeInTheDocument(),
    );
    await usuario.keyboard("{F3}");
    const janela = screen.getByRole("dialog", { name: "Cancelar a venda?" });
    // Desistir mantem o cupom: um F3 sem querer nao pode custar a venda.
    await usuario.click(within(janela).getByRole("button", { name: "Continuar vendendo" }));
    expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeInTheDocument();

    await usuario.keyboard("{F3}");
    await usuario.click(screen.getByRole("button", { name: "Cancelar a venda" }));
    expect(screen.queryByLabelText("Quantidade de Água 500ml")).toBeNull();
    expect(screen.getByText("Nenhum item nesta venda.")).toBeInTheDocument();
  });

  it("sem item, F2 e F3 nao abrem nada", async () => {
    const usuario = montarCaixa();
    await usuario.keyboard("{F2}{F3}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("F9 abre a gaveta, F10 o fechamento, e o Esc fecha a janela", async () => {
    const usuario = montarCaixa();
    await usuario.keyboard("{F9}");
    expect(screen.getByRole("dialog", { name: "Movimentações do caixa" })).toHaveTextContent(
      "formulario da gaveta",
    );
    // Com uma janela aberta, as teclas param: F10 nao empilha outra por cima.
    await usuario.keyboard("{F10}");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await usuario.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();

    await usuario.keyboard("{F10}");
    expect(screen.getByRole("dialog", { name: "Fechar o caixa" })).toHaveTextContent(
      "formulario do fechamento",
    );
    await usuario.click(screen.getByRole("button", { name: "Fechar janela" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sem permissao de gaveta ou de fechamento, os botoes nao aparecem", () => {
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /Movimentações/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Fechar caixa/ })).toBeNull();
  });
});

describe("o desconto de pagamento no caixa", () => {
  const PIX = { percentual: "10.0000", formas: ["cash", "pix"] };

  async function cupomDeDuasAguas(
    fechar: ReturnType<typeof vi.fn>,
    produto: ProdutoNoBalcao = AGUA,
    regra: typeof PIX | null = PIX,
  ) {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([produto])}
        fecharCupom={fechar}
        descontoDePagamento={regra}
      />,
    );
    await usuario.type(screen.getByLabelText(/Código de barras/i), `${produto.sku}{Enter}`);
    await waitFor(() =>
      expect(screen.getByLabelText(`Quantidade de ${produto.name}`)).toBeInTheDocument(),
    );
    await usuario.type(screen.getByLabelText(/Código de barras/i), `${produto.sku}{Enter}`);
    await waitFor(() =>
      expect(screen.getByLabelText(`Quantidade de ${produto.name}`)).toHaveValue("2"),
    );
    // O desconto e a forma de pagamento moram na janela de receber (F2).
    await usuario.click(screen.getByRole("button", { name: /Receber/i }));
    return usuario;
  }

  it("sem regra na loja, o caixa nao oferece", async () => {
    await cupomDeDuasAguas(vi.fn(), AGUA, null);
    expect(screen.queryByLabelText(/Desconto para/)).toBeNull();
  });

  it("ligado, mostra o desconto, preenche o Pix com o total certo e avisa a API", async () => {
    const fechar = vi.fn(async () => ({ ok: false, mensagem: "x" }) as const);
    const usuario = await cupomDeDuasAguas(fechar);
    await usuario.click(screen.getByLabelText(/Desconto para Dinheiro ou Pix \(10%\)/));
    expect(screen.getByLabelText("Desconto de pagamento")).toHaveTextContent("0,70");

    await usuario.click(screen.getByRole("button", { name: /Adicionar forma/i }));
    expect(screen.getByLabelText("Valor pago")).toHaveValue("6.30");
    await usuario.selectOptions(screen.getByLabelText("Forma de pagamento"), "pix");
    await usuario.click(screen.getByRole("button", { name: /Finalizar venda/i }));
    expect(fechar).toHaveBeenCalledWith(
      "01a0-sessao",
      expect.objectContaining({ paymentDiscount: true }),
    );
  });

  it("a forma ja preenchida com o total sem desconto e refeita ao ligar", async () => {
    const usuario = await cupomDeDuasAguas(vi.fn());
    expect(screen.getByLabelText("Valor pago")).toHaveValue("7.00");
    await usuario.click(screen.getByLabelText(/Desconto para/));
    expect(screen.queryByLabelText("Valor pago")).toBeNull();
  });

  it("cartao com o desconto ligado e avisado antes do clique", async () => {
    const usuario = await cupomDeDuasAguas(vi.fn());
    await usuario.click(screen.getByLabelText(/Desconto para/));
    await usuario.click(screen.getByRole("button", { name: /Adicionar forma/i }));
    await usuario.selectOptions(screen.getByLabelText("Forma de pagamento"), "credit");
    expect(screen.getByRole("alert")).toHaveTextContent(/só em Dinheiro ou Pix/);
  });

  it("o teto do produto entra na previa", async () => {
    const usuario = await cupomDeDuasAguas(vi.fn(), {
      ...AGUA,
      teto: { tipo: "percent", valor: "5" },
    });
    await usuario.click(screen.getByLabelText(/Desconto para/));
    expect(screen.getByLabelText("Desconto de pagamento")).toHaveTextContent("0,35");
  });

  it("a conta da linha: para baixo no centavo, e nunca acima do teto", () => {
    expect(descontoDaLinhaEmCentavos(355, 1, 10, null)).toBe(35);
    expect(descontoDaLinhaEmCentavos(15000, 1, 10, { tipo: "amount", valor: "8" })).toBe(800);
    expect(descontoDaLinhaEmCentavos(15000, 2, 10, { tipo: "amount", valor: "8" })).toBe(1500);
    expect(descontoDaLinhaEmCentavos(1000, 1, 10, { tipo: "percent", valor: "0" })).toBe(0);
    expect(descontoDaLinhaEmCentavos(0, 1, 10, null)).toBe(0);
    expect(descontoDaLinhaEmCentavos(Number.NaN, 1, 10, null)).toBe(0);
  });

  it("a acao manda o pedido de desconto so quando ligado", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { numero: "PED-1" } });
    const cupom = {
      items: [{ codigo: "AGUA-500", quantity: "1" }],
      payments: [{ method: "pix", amount: "3.15" }],
    };
    await fecharCupom("s", { ...cupom, paymentDiscount: true });
    expect(chamarApi.mock.calls[0]![1].body.paymentDiscount).toBe(true);
    await fecharCupom("s", cupom);
    expect(chamarApi.mock.calls[1]![1].body).not.toHaveProperty("paymentDiscount");
  });
});

describe("o cartao fidelidade no caixa", () => {
  const TERCO: ProdutoNoBalcao = {
    id: "01a0-terco",
    sku: "TER-50",
    name: "Terço",
    unitCode: "UN",
    casasDaUnidade: 0,
    salePrice: "50.00",
  };
  const PROGRAMA = {
    isActive: true,
    stepAmount: "100.000000",
    stampsForReward: 10,
    rewardAmount: "150.000000",
  };
  const buscar = vi.fn(async () => ({
    ok: true as const,
    clientes: [{ id: "01a0-maria", nome: "Maria", documento: "12345678909" }],
  }));
  const cartaoCom = (stamps: number) =>
    vi.fn(async () => ({
      ok: true as const,
      cartao: {
        customerId: "01a0-maria",
        stamps,
        premioDisponivel: stamps >= 10,
        programa: PROGRAMA,
      },
    }));

  async function montar(
    fechar: ReturnType<typeof vi.fn>,
    stamps: number,
    quantidade: string,
    regraDePagamento: { percentual: string; formas: string[] } | null = null,
  ) {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([TERCO])}
        fecharCupom={fechar}
        descontoDePagamento={regraDePagamento}
        buscarClientes={buscar}
        consultarCartao={cartaoCom(stamps)}
      />,
    );
    await usuario.type(screen.getByLabelText(/Código de barras/i), "TER-50{Enter}");
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Terço")).toBeInTheDocument());
    const qtd = screen.getByLabelText("Quantidade de Terço");
    await usuario.clear(qtd);
    await usuario.type(qtd, quantidade);
    await usuario.click(screen.getByRole("button", { name: /Receber/i }));
    await usuario.type(screen.getByLabelText(/Cliente \(cartão fidelidade\)/), "Maria{Enter}");
    await usuario.click(await screen.findByRole("button", { name: /Maria/ }));
    await screen.findByLabelText("Selos do cartão");
    return usuario;
  }

  it("sem cliente, avisa que a venda nao ganha selo", async () => {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="s"
        moeda="BRL"
        consultarProduto={catalogoDublê([TERCO])}
        fecharCupom={vi.fn()}
        buscarClientes={buscar}
        consultarCartao={cartaoCom(0)}
      />,
    );
    await usuario.type(screen.getByLabelText(/Código de barras/i), "TER-50{Enter}");
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Terço")).toBeInTheDocument());
    await usuario.click(screen.getByRole("button", { name: /Receber/i }));
    expect(screen.getByText(/não ganha selo/)).toBeInTheDocument();
  });

  it("identificado: mostra os selos e quantos a compra da, sem guardar fracao", async () => {
    const fechar = vi.fn(async () => ({ ok: false, mensagem: "x" }) as const);
    const usuario = await montar(fechar, 3, "3");
    expect(screen.getByLabelText("Selos do cartão")).toHaveTextContent("3 de 10 selos");
    expect(screen.getByText("Esta compra dá 1 selo.")).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: /Adicionar forma/i }));
    await usuario.click(screen.getByRole("button", { name: /Finalizar venda/i }));
    expect(fechar).toHaveBeenCalledWith(
      "01a0-sessao",
      expect.objectContaining({ customerId: "01a0-maria" }),
    );
  });

  it("com o desconto de pagamento, a tela diz que nao ha selo", async () => {
    const usuario = await montar(vi.fn(), 3, "4", { percentual: "10", formas: ["pix"] });
    await usuario.click(screen.getByLabelText(/Desconto para Pix/));
    expect(screen.getByText(/não ganha selo/)).toBeInTheDocument();
  });

  it("o premio cobre a compra inteira: total zero, finaliza sem forma de pagamento", async () => {
    const fechar = vi.fn(async () => ({ ok: false, mensagem: "x" }) as const);
    const usuario = await montar(fechar, 10, "2");
    expect(screen.getByText("prêmio disponível")).toBeInTheDocument();
    await usuario.click(screen.getByLabelText(/Usar o prêmio do cartão/));
    expect(screen.getByLabelText("Prêmio do cartão")).toHaveTextContent("100,00");
    await usuario.click(screen.getByRole("button", { name: /Finalizar venda/i }));
    expect(fechar).toHaveBeenCalledWith(
      "01a0-sessao",
      expect.objectContaining({ useLoyaltyReward: true, payments: [] }),
    );
  });

  it("premio e Pix juntos: os 10% valem so sobre o que se paga", async () => {
    const usuario = await montar(vi.fn(), 10, "6", { percentual: "10", formas: ["pix"] });
    await usuario.click(screen.getByLabelText(/Usar o prêmio do cartão/));
    await usuario.click(screen.getByLabelText(/Desconto para Pix/));
    // 300 - 150 de premio = 150; 10% de 150 = 15.
    expect(screen.getByLabelText("Prêmio do cartão")).toHaveTextContent("150,00");
    expect(screen.getByLabelText("Desconto de pagamento")).toHaveTextContent("15,00");
  });

  it("sem selo suficiente, o premio nao e oferecido", async () => {
    await montar(vi.fn(), 9, "2");
    expect(screen.queryByLabelText(/Usar o prêmio/)).toBeNull();
  });

  it("a acao manda o premio, e aceita cupom sem pagamento so com ele", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { numero: "PED-1" } });
    const cupom = { items: [{ codigo: "TER-50", quantity: "1" }], payments: [] };
    const sem = await fecharCupom("s", cupom);
    expect(sem).toMatchObject({ ok: false, mensagem: /como o cliente pagou/ });
    await fecharCupom("s", { ...cupom, customerId: "c", useLoyaltyReward: true });
    expect(chamarApi.mock.calls[0]![1].body).toMatchObject({
      useLoyaltyReward: true,
      customerId: "c",
    });
  });
});

describe("abrir o primeiro caixa pela frente de caixa", () => {
  /** Responde cada rota da API com o que o caso montou. */
  function api(rotas: Record<string, unknown>) {
    chamarApi.mockImplementation(async (caminho: string, opcoes?: { method?: string }) => {
      const chave = `${opcoes?.method ?? "GET"} ${caminho.split("?")[0]}`;
      if (!(chave in rotas)) throw new Error(`rota inesperada: ${chave}`);
      return { ok: true, data: rotas[chave] };
    });
  }

  function chamadas(metodo: string, caminho: string) {
    return chamarApi.mock.calls.filter(
      ([c, o]) => c.split("?")[0] === caminho && (o?.method ?? "GET") === metodo,
    );
  }

  function formulario(fundo: string) {
    const dados = new FormData();
    dados.set("openingAmount", fundo);
    return dados;
  }

  const MATRIZ = { id: "filial-matriz", isHeadquarters: true, isActive: true };
  const OUTRA = { id: "filial-2", isHeadquarters: false, isActive: true };
  const DEPOSITO = { id: "dep-1", code: "D1", branchId: "filial-matriz", isActive: true };

  it("loja nova: cria o terminal na matriz, o consumidor padrao e abre o turno", async () => {
    api({
      "GET /pos/terminals": [],
      "GET /companies/current/branches": [OUTRA, MATRIZ],
      "GET /inventory/warehouses": [{ ...DEPOSITO, id: "dep-2", branchId: "filial-2" }, DEPOSITO],
      "GET /pos/settings": { defaultCustomerId: null },
      "GET /registry/partners": { items: [] },
      "POST /pos/terminals": { id: "term-1" },
      "POST /registry/partners": { id: "consumidor-1" },
      "PUT /pos/settings": {},
      "POST /pos/sessions": { id: "sessao-1" },
    });
    await prepararCaixa({ ok: false }, formulario("50.00"));

    expect(chamadas("POST", "/pos/terminals")[0]![1].body).toEqual({
      branchId: "filial-matriz",
      code: "CX01",
      name: "Caixa 1",
      warehouseId: "dep-1",
    });
    expect(chamadas("POST", "/registry/partners")[0]![1].body).toMatchObject({
      legalName: "Consumidor final",
      roles: ["customer"],
    });
    expect(chamadas("PUT", "/pos/settings")[0]![1].body).toEqual({
      defaultCustomerId: "consumidor-1",
    });
    expect(chamadas("POST", "/pos/sessions")[0]![1].body).toMatchObject({
      terminalId: "term-1",
      openingAmount: "50.00",
    });
  });

  it("repetir depois de falha no meio reaproveita, em vez de duplicar", async () => {
    api({
      "GET /pos/terminals": [{ id: "term-1", code: "CX01", isActive: true }],
      "GET /companies/current/branches": [MATRIZ],
      "GET /inventory/warehouses": [DEPOSITO],
      "GET /pos/settings": { defaultCustomerId: null },
      "GET /registry/partners": {
        items: [{ id: "consumidor-velho", legalName: "consumidor final" }],
      },
      "PUT /pos/settings": {},
      "POST /pos/sessions": { id: "sessao-1" },
    });
    await prepararCaixa({ ok: false }, formulario("0"));
    expect(chamadas("POST", "/pos/terminals")).toHaveLength(0);
    expect(chamadas("POST", "/registry/partners")).toHaveLength(0);
    expect(chamadas("PUT", "/pos/settings")[0]![1].body).toEqual({
      defaultCustomerId: "consumidor-velho",
    });
  });

  it("codigo de terminal desativado nao e reusado", async () => {
    api({
      "GET /pos/terminals": [
        { id: "velho", code: "CX01", isActive: false },
        { id: "velho2", code: "cx02", isActive: false },
      ],
      "GET /companies/current/branches": [MATRIZ],
      "GET /inventory/warehouses": [DEPOSITO],
      "GET /pos/settings": { defaultCustomerId: "consumidor-1" },
      "POST /pos/terminals": { id: "term-3" },
      "POST /pos/sessions": { id: "sessao-1" },
    });
    await prepararCaixa({ ok: false }, formulario("0"));
    expect(chamadas("POST", "/pos/terminals")[0]![1].body).toMatchObject({
      code: "CX03",
      name: "Caixa 3",
    });
    // Consumidor ja configurado: nao mexe.
    expect(chamadas("GET", "/registry/partners")).toHaveLength(0);
  });

  it("instalacao nova sem deposito: cria o Loja da matriz, e o caixa sai dele", async () => {
    api({
      "GET /pos/terminals": [],
      "GET /companies/current/branches": [MATRIZ],
      // O desativado nao conta, mas o codigo dele continua ocupado.
      "GET /inventory/warehouses": [{ ...DEPOSITO, code: "LOJA", isActive: false }],
      "GET /pos/settings": { defaultCustomerId: "consumidor-1" },
      "POST /inventory/warehouses": { id: "dep-novo" },
      "POST /pos/terminals": { id: "term-1" },
      "POST /pos/sessions": { id: "sessao-1" },
    });
    await prepararCaixa({ ok: false }, formulario("0"));
    expect(chamadas("POST", "/inventory/warehouses")[0]![1].body).toEqual({
      branchId: "filial-matriz",
      code: "LOJA-2",
      name: "Loja",
    });
    expect(chamadas("POST", "/pos/terminals")[0]![1].body).toMatchObject({
      warehouseId: "dep-novo",
    });
  });

  it("a recusa da API chega na tela, e o turno nao abre", async () => {
    chamarApi.mockImplementation(async (caminho: string) =>
      caminho === "/pos/terminals"
        ? {
            ok: false,
            error: { code: "FORBIDDEN", message: "Sem permissão.", details: [], traceId: "t" },
          }
        : { ok: true, data: [] },
    );
    const resposta = await prepararCaixa({ ok: false }, formulario("0"));
    expect(resposta).toMatchObject({ ok: false });
    expect(chamadas("POST", "/pos/sessions")).toHaveLength(0);
  });
});

describe("vendas em espera no caixa", () => {
  afterEach(cleanup);

  function esperaDublê(inicial: VendaEmEspera[] = []) {
    const guardadas = [...inicial];
    return {
      guardadas,
      acoes: {
        terminalId: "01a0-terminal",
        listar: vi.fn(async () => ({ ok: true as const, vendas: [...guardadas] })),
        guardar: vi.fn(async (_t: string, venda: Parameters<GuardarEmEspera>[1]) => {
          guardadas.push({
            id: `espera-${guardadas.length + 1}`,
            label: venda.label ?? null,
            customerId: venda.customerId ?? null,
            customerName: venda.customerName ?? null,
            items: venda.items,
            createdAt: "2026-12-22T15:00:00.000Z",
          });
          return { ok: true as const };
        }),
        retomar: vi.fn(async (id: string) => {
          const i = guardadas.findIndex((v) => v.id === id);
          if (i < 0)
            return { ok: false as const, mensagem: "Esta venda em espera não existe mais." };
          const [venda] = guardadas.splice(i, 1);
          return { ok: true as const, venda: venda! };
        }),
      },
    };
  }

  function montar(acoes: AcoesDeEspera, produtos: readonly ProdutoNoBalcao[] = [AGUA, BANANA]) {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê(produtos)}
        fecharCupom={vi.fn()}
        espera={acoes}
      />,
    );
    return usuario;
  }

  it("F4 pede confirmação, guarda só código e quantidade, e libera o caixa", async () => {
    const { acoes } = esperaDublê();
    const usuario = montar(acoes);
    await usuario.type(screen.getByLabelText(/Código de barras/i), "AGUA-500{Enter}");
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeVisible());

    await usuario.keyboard("{F4}");
    const janela = screen.getByRole("dialog", { name: "Colocar em espera" });
    expect(janela).toHaveTextContent("Deseja realmente colocar esta venda em espera?");
    await usuario.type(within(janela).getByLabelText(/Nome para lembrar/), "senhora da vela");
    await usuario.click(within(janela).getByRole("button", { name: "Colocar em espera" }));

    await waitFor(() => expect(screen.getByText("Nenhum item nesta venda.")).toBeVisible());
    expect(acoes.guardar).toHaveBeenCalledWith("01a0-terminal", {
      items: [{ codigo: "AGUA-500", quantity: "1" }],
      label: "senhora da vela",
    });
    expect(screen.getByRole("button", { name: /Em espera \(1\)/ })).toBeVisible();
  });

  it("voltar da confirmação mantém a venda na tela", async () => {
    const { acoes } = esperaDublê();
    const usuario = montar(acoes);
    await usuario.type(screen.getByLabelText(/Código de barras/i), "AGUA-500{Enter}");
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeVisible());
    await usuario.keyboard("{F4}");
    await usuario.click(screen.getByRole("button", { name: "Voltar para a venda" }));
    expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeVisible();
    expect(acoes.guardar).not.toHaveBeenCalled();
  });

  it("sem item, F4 não abre nada", async () => {
    const { acoes } = esperaDublê();
    const usuario = montar(acoes);
    await usuario.keyboard("{F4}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("F6 lista e retoma: os itens voltam com o preço de agora e saem da lista", async () => {
    const { acoes, guardadas } = esperaDublê([
      {
        id: "espera-1",
        label: "senhora da vela",
        customerId: null,
        customerName: null,
        items: [
          { codigo: "AGUA-500", quantity: "3" },
          { codigo: "KG-BANANA", quantity: "0.5" },
        ],
        createdAt: "2026-12-22T15:00:00.000Z",
      },
    ]);
    const usuario = montar(acoes);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Em espera \(1\)/ })).toBeVisible(),
    );

    await usuario.keyboard("{F6}");
    const janela = await screen.findByRole("dialog", { name: "Vendas em espera" });
    await usuario.click(
      await within(janela).findByRole("button", { name: "Retomar senhora da vela" }),
    );

    await waitFor(() => expect(screen.getByLabelText("Quantidade de Água 500ml")).toHaveValue("3"));
    expect(screen.getByLabelText("Quantidade de Banana")).toHaveValue("0.5");
    // 3 x 3,50 + 0,5 x 6,00 = 13,50
    expect(screen.getByLabelText("Total da compra")).toHaveTextContent("13,50");
    expect(guardadas).toHaveLength(0);
  });

  it("o produto que saiu do cadastro não volta, e a tela diz qual", async () => {
    const { acoes } = esperaDublê([
      {
        id: "espera-1",
        label: null,
        customerId: null,
        customerName: null,
        items: [
          { codigo: "AGUA-500", quantity: "1" },
          { codigo: "SUMIU-1", quantity: "1" },
        ],
        createdAt: "2026-12-22T15:00:00.000Z",
      },
    ]);
    const usuario = montar(acoes);
    await usuario.keyboard("{F6}");
    const janela = await screen.findByRole("dialog", { name: "Vendas em espera" });
    await usuario.click(
      await within(janela).findByRole("button", { name: "Retomar Venda sem nome" }),
    );
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeVisible());
    expect(screen.getByRole("alert")).toHaveTextContent("SUMIU-1");
  });

  it("com venda na tela, não deixa retomar outra por cima", async () => {
    const { acoes } = esperaDublê([
      {
        id: "espera-1",
        label: "outra",
        customerId: null,
        customerName: null,
        items: [{ codigo: "KG-BANANA", quantity: "1" }],
        createdAt: "2026-12-22T15:00:00.000Z",
      },
    ]);
    const usuario = montar(acoes);
    await usuario.type(screen.getByLabelText(/Código de barras/i), "AGUA-500{Enter}");
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Água 500ml")).toBeVisible());
    await usuario.keyboard("{F6}");
    const janela = await screen.findByRole("dialog", { name: "Vendas em espera" });
    expect(janela).toHaveTextContent("Há uma venda na tela");
    expect(await within(janela).findByRole("button", { name: "Retomar outra" })).toBeDisabled();
  });

  it("sem as ações de espera, os botões não aparecem", () => {
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /espera/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Monitor/ })).toBeNull();
  });
});

describe("o monitor do turno", () => {
  afterEach(cleanup);

  it("soma cada forma líquida do troco e lista cada venda uma vez", () => {
    render(
      <MonitorDoTurno
        sessao={sessao({
          conferencia: { ...sessao().conferencia, sangrias: "20.000000", esperado: "110.000000" },
        })}
        terminal="Caixa 1"
        moeda="BRL"
        vendas={[
          {
            saleId: "v1",
            numero: "PED-1",
            total: "30.000000",
            cliente: "Consumidor final",
            status: "fulfilled",
            occurredAt: "2026-12-22T13:00:00.000Z",
            // Deu 50 em dinheiro numa compra de 30: na gaveta ficaram 30.
            formas: [{ method: "cash", amount: "50.000000", changeAmount: "20.000000" }],
          },
          {
            saleId: "v2",
            numero: "PED-2",
            total: "15.000000",
            cliente: "Maria",
            status: "fulfilled",
            occurredAt: "2026-12-22T14:00:00.000Z",
            formas: [
              { method: "pix", amount: "10.000000", changeAmount: "0.000000" },
              { method: "debit", amount: "5.000000", changeAmount: "0.000000" },
            ],
          },
          {
            saleId: "v3",
            numero: null,
            total: null,
            cliente: null,
            status: null,
            occurredAt: "2026-12-22T15:00:00.000Z",
            formas: [{ method: "pix", amount: "2.000000", changeAmount: "0.000000" }],
          },
        ]}
      />,
    );
    const entradas = screen.getByRole("region", { name: "Entradas por forma de pagamento" });
    expect(entradas).toHaveTextContent(/Dinheiro\s*R\$\s*30,00/);
    expect(entradas).toHaveTextContent(/Pix\s*R\$\s*12,00/);
    expect(entradas).toHaveTextContent(/Cartão de débito\s*R\$\s*5,00/);
    expect(entradas).toHaveTextContent(/Total vendido\s*R\$\s*47,00/);

    const lista = screen.getByRole("region", { name: "Vendas do caixa" });
    expect(within(lista).getAllByRole("row")).toHaveLength(4);
    expect(lista).toHaveTextContent("Pix + Cartão de débito");
    expect(lista).toHaveTextContent("(sem número)");

    expect(screen.getByRole("region", { name: "Gaveta" })).toHaveTextContent(/R\$\s*110,00/);
    expect(screen.getByText("Troco inicial").nextSibling).toHaveTextContent(/R\$\s*100,00/);
  });

  it("F8 abre o monitor no caixa", async () => {
    const usuario = userEvent.setup();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([AGUA])}
        fecharCupom={vi.fn()}
        monitor={<p>conteudo do monitor</p>}
      />,
    );
    await usuario.keyboard("{F8}");
    expect(screen.getByRole("dialog", { name: "Monitor de vendas" })).toHaveTextContent(
      "conteudo do monitor",
    );
  });
});

describe("as acoes da venda em espera", () => {
  afterEach(() => chamarApi.mockReset());

  const recusa = {
    ok: false,
    error: { code: "NOT_FOUND", message: "Terminal não encontrado nesta empresa.", details: [] },
  };

  it("lista pelo terminal e repassa a recusa da API como mensagem", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: [] });
    expect(await listarEmEspera("t1")).toEqual({ ok: true, vendas: [] });
    expect(chamarApi).toHaveBeenLastCalledWith("/pos/terminals/t1/held-sales");

    chamarApi.mockResolvedValueOnce(recusa);
    expect(await listarEmEspera("t1")).toEqual({
      ok: false,
      mensagem: "Terminal não encontrado nesta empresa.",
    });
  });

  it("guarda so codigo e quantidade; o nome do cliente so vai junto do cliente", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    await guardarEmEspera("t1", {
      items: [{ codigo: "AGUA-500", quantity: "2" }],
      label: "  vela  ",
      customerName: "solto",
    });
    expect(chamarApi).toHaveBeenLastCalledWith("/pos/terminals/t1/held-sales", {
      method: "POST",
      body: { items: [{ codigo: "AGUA-500", quantity: "2" }], label: "vela" },
    });

    await guardarEmEspera("t1", {
      items: [{ codigo: "AGUA-500", quantity: "1" }],
      customerId: "c1",
      customerName: "Maria",
    });
    expect(chamarApi).toHaveBeenLastCalledWith("/pos/terminals/t1/held-sales", {
      method: "POST",
      body: {
        items: [{ codigo: "AGUA-500", quantity: "1" }],
        customerId: "c1",
        customerName: "Maria",
      },
    });
  });

  it("venda vazia nem chega a API; recusa da API vira mensagem", async () => {
    expect(await guardarEmEspera("t1", { items: [] })).toEqual({
      ok: false,
      mensagem: "Não há o que guardar: a venda está vazia.",
    });
    expect(chamarApi).not.toHaveBeenCalled();

    chamarApi.mockResolvedValueOnce(recusa);
    expect(await guardarEmEspera("t1", { items: [{ codigo: "X", quantity: "1" }] })).toMatchObject({
      ok: false,
    });
  });

  it("retoma pelo id e devolve a venda, ou a recusa", async () => {
    const venda = { id: "e1", items: [{ codigo: "X", quantity: "1" }] };
    chamarApi.mockResolvedValueOnce({ ok: true, data: venda });
    expect(await retomarEmEspera("e1")).toEqual({ ok: true, venda });
    expect(chamarApi).toHaveBeenLastCalledWith("/pos/held-sales/e1/resume", { method: "POST" });

    chamarApi.mockResolvedValueOnce(recusa);
    expect(await retomarEmEspera("e1")).toMatchObject({ ok: false });
  });
});
