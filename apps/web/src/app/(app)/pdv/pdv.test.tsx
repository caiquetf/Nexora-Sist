import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
const { fecharCupom, definirConsumidorPadrao } = await import("./acoes");
import type { ProdutoNoBalcao, SessaoDetalhe } from "./tipos";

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
    await waitFor(() => expect(screen.getByText("Água 500ml")).toBeInTheDocument());
    await usuario.type(campo, "AGUA-500{Enter}");

    // Uma linha, quantidade 2 - e nao duas linhas de 1: um cupom com tres
    // linhas iguais e mais dificil de conferir com o cliente na frente.
    await waitFor(() => expect(screen.getByLabelText("Quantidade de Água 500ml")).toHaveValue("2"));
    expect(screen.getAllByText("Água 500ml")).toHaveLength(1);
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
    await waitFor(() => expect(screen.getByText("Banana")).toBeInTheDocument());
    // Sugerir "1" num produto vendido por quilo faria o cupom fechar com um
    // quilo de banana sempre que o operador esquecesse de pesar.
    expect(screen.getByLabelText("Quantidade de Banana")).toHaveValue("");
  });

  /**
   * A VIRGULA DO TECLADO BRASILEIRO, e o item que saia de graca.
   *
   * O campo de peso e texto livre com `inputMode="decimal"`, e o teclado
   * brasileiro produz virgula. `Number("1,5")` e `NaN`, e o `|| 0` que existia
   * aqui - posto justamente para proteger do `NaN` - transformava o item em
   * ZERO: a linha mostrava R$ 0,00, o total ignorava a mercadoria, e o
   * operador recebia o dinheiro por esse valor.
   *
   * 1,5 kg a R$ 6,00 sao R$ 9,00.
   */
  it("quantidade com vírgula é o número que o operador quis dizer, e não zero", async () => {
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
    await waitFor(() => expect(screen.getByText("Banana")).toBeInTheDocument());
    await usuario.type(screen.getByLabelText("Quantidade de Banana"), "1,5");

    // "Falta pagar" e o numero que o operador COBRA do cliente. Era R$ 0,00.
    await waitFor(() => expect(screen.getByLabelText("Falta pagar")).toHaveTextContent("R$ 9,00"));
  });

  /**
   * E o que NAO e numero precisa APARECER, em vez de virar zero.
   *
   * Zero e um total plausivel: ninguem confere uma linha que diz R$ 0,00 e
   * conclui que a balanca falhou. "Quantidade?" obriga a olhar.
   */
  it("quantidade ilegível aparece na linha e impede fechar o cupom", async () => {
    const usuario = userEvent.setup();
    const fechar = vi.fn();
    render(
      <Balcao
        sessionId="01a0-sessao"
        moeda="BRL"
        consultarProduto={catalogoDublê([BANANA])}
        fecharCupom={fechar}
      />,
    );

    await usuario.type(screen.getByLabelText(/Código de barras/i), "KG-BANANA{Enter}");
    await waitFor(() => expect(screen.getByText("Banana")).toBeInTheDocument());
    await usuario.type(screen.getByLabelText("Quantidade de Banana"), "um quilo");

    expect(screen.getByText("Quantidade?")).toBeInTheDocument();

    // O botao diz POR QUE nao da para fechar. "Pagamento incompleto" mandaria
    // o operador mexer no lugar errado.
    expect(screen.getByRole("button", { name: /Quantidade inválida/i })).toBeDisabled();
    expect(fechar).not.toHaveBeenCalled();
  });

  /**
   * O pagamento tinha o defeito GEMEO, por outra funcao.
   *
   * `Number.parseFloat("1,5")` nao e `NaN` - e `1`. O parseFloat PARA na
   * virgula e devolve a parte inteira, que parece um numero plausivel: R$ 3,50
   * digitado com virgula virava R$ 3,00, e o botao travava em "Pagamento
   * incompleto" com o cliente tendo pago certo.
   */
  it("valor pago com vírgula vale o que foi digitado", async () => {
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
    await waitFor(() => expect(screen.getByText("Água 500ml")).toBeInTheDocument());

    await usuario.click(screen.getByRole("button", { name: /Adicionar forma/i }));
    await usuario.clear(screen.getByLabelText("Valor pago"));
    await usuario.type(screen.getByLabelText("Valor pago"), "3,50");

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Finalizar venda/i })).toBeEnabled(),
    );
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
    await waitFor(() => expect(screen.getByText("Água 500ml")).toBeInTheDocument());

    await usuario.click(screen.getByRole("button", { name: /Adicionar forma/i }));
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
    expect(screen.getByText(/prévia/i)).toBeInTheDocument();
    expect(screen.getByText(/vêm do catálogo no servidor/i)).toBeInTheDocument();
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
    await waitFor(() => expect(screen.getByText("Água 500ml")).toBeInTheDocument());
    await usuario.click(screen.getByRole("button", { name: /Adicionar forma/i }));

    const valor = await screen.findByLabelText("Valor pago");
    await usuario.clear(valor);
    await usuario.type(valor, "1.00");

    // O servidor cria a venda ANTES de conferir o pagamento - e a ordem certa,
    // porque dinheiro na gaveta sem venda seria pior. Um valor digitado a menos
    // viraria venda concluida, estoque baixado e titulo em aberto, sem
    // pagamento. A API recusa; o que a tela evita e o operador chegar la.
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
    await waitFor(() => expect(screen.getByText("Banana")).toBeInTheDocument());
    await usuario.type(screen.getByLabelText("Quantidade de Banana"), "1,5");

    // `Number("1,5")` e `NaN`, e `NaN` contamina o total, a falta e o troco de
    // uma vez: a tela mostraria "NaN" nos tres e preencheria a primeira forma
    // de pagamento com ele.
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: /Adicionar forma/i }));
    expect(await screen.findByLabelText("Valor pago")).not.toHaveValue("NaN");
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
    expect(screen.getByRole("button", { name: /Finalizar venda/i })).toBeDisabled();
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
    await waitFor(() => expect(screen.getByText("Água 500ml")).toBeInTheDocument());
    await usuario.click(screen.getByRole("button", { name: /Adicionar forma/i }));
    await usuario.click(screen.getByRole("button", { name: /Finalizar venda/i }));

    const cupom = await screen.findByRole("region", { name: /Venda PED-000001/i });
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
