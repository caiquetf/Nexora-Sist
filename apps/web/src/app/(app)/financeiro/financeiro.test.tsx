import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * Telas do Financeiro.
 *
 * O que estes casos protegem nao e o desenho: e o que a tela PROMETE sobre
 * dinheiro. Uma baixa registrada com o valor errado sai do caixa e volta na
 * conferencia do mes; um titulo cancelado por engano some da cobranca.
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
  usePathname: () => "/financeiro/titulos",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  redirect: (destino: string) => redirecionou(destino),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const { ListaDeTitulos } = await import("./titulos/lista");
const { FichaDoTitulo } = await import("./titulos/[documentId]/ficha");
const { baixarTitulo, lancarNoRazao } = await import("./acoes");
import { ESTADO_INICIAL } from "../../../lib/formulario";
import { urgencia, type ContaContabil, type TituloDetalhe, type TituloResumo } from "./tipos";

const CONTAS: ContaContabil[] = [
  {
    id: "01a0-caixa",
    code: "1.01",
    name: "Caixa",
    parentId: null,
    path: "1.01.",
    kind: "asset",
    normalSide: "debit",
    isPostable: true,
    isActive: true,
    nivel: 1,
  },
  {
    id: "01a0-grupo",
    code: "4",
    name: "Despesas",
    parentId: null,
    path: "4.",
    kind: "expense",
    normalSide: "debit",
    isPostable: false,
    isActive: true,
    nivel: 0,
  },
];

const RESUMO: TituloResumo = {
  id: "01a0-titulo",
  number: "REC-000001",
  kind: "receivable",
  partnerId: "01a0-cliente",
  description: "Serviço",
  issueDate: "2026-08-01",
  dueDate: "2026-09-01",
  amount: "1000.000000",
  settledAmount: "0.000000",
  openAmount: "1000.000000",
  status: "open",
  entryId: "01a0-lancamento",
};

function detalhe(parcial: Partial<TituloDetalhe> = {}): TituloDetalhe {
  return {
    ...RESUMO,
    branchId: "01a0-matriz",
    accountId: "01a0-clientes",
    costCenterId: null,
    origin: "manual",
    referenceId: null,
    cancelledAt: null,
    cancelReason: null,
    baixas: [],
    ...parcial,
  };
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("lista de títulos", () => {
  it("diz que o título VENCEU, e não apenas o pinta de vermelho", () => {
    // Cor sozinha não chega a quem não a distingue, e vencimento é a
    // informação que decide quem se liga para cobrar hoje.
    render(
      <ListaDeTitulos
        titulos={[{ ...RESUMO, dueDate: "2020-01-01" }]}
        total={1}
        page={1}
        pageSize={25}
        moeda="BRL"
        nomeDoParceiro={new Map([["01a0-cliente", "Padaria Central"]])}
      />,
    );
    expect(screen.getByText(/vencido/i)).toBeInTheDocument();
  });

  it("mostra o parceiro pelo nome, e diz quando ele sumiu do cadastro", () => {
    render(
      <ListaDeTitulos
        titulos={[RESUMO]}
        total={1}
        page={1}
        pageSize={25}
        moeda="BRL"
        nomeDoParceiro={new Map()}
      />,
    );
    expect(screen.getByText(/removido do cadastro/i)).toBeInTheDocument();
  });

  it("mostra o que falta receber, e não só o valor do título", () => {
    render(
      <ListaDeTitulos
        titulos={[{ ...RESUMO, settledAmount: "400.000000", openAmount: "600.000000" }]}
        total={1}
        page={1}
        pageSize={25}
        moeda="BRL"
        nomeDoParceiro={new Map([["01a0-cliente", "Padaria"]])}
      />,
    );
    expect(screen.getByText("R$ 1.000,00")).toBeInTheDocument();
    expect(screen.getByText("R$ 600,00")).toBeInTheDocument();
  });
});

describe("urgência do vencimento", () => {
  it("título quitado nunca aparece como vencido", () => {
    // Cobrar quem já pagou é o pior desfecho desta tela.
    expect(urgencia("2020-01-01", "settled")).toBe("futuro");
    expect(urgencia("2020-01-01", "cancelled")).toBe("futuro");
    expect(urgencia("2020-01-01", "open")).toBe("vencido");
  });

  it("às 22h de Brasília, o que vence hoje ainda vence HOJE", () => {
    // Em UTC ja e o dia seguinte, e a lista mostrava o titulo como vencido -
    // quem cobra liga para o cliente que ainda esta no prazo.
    const original = process.env.TZ;
    process.env.TZ = "America/Sao_Paulo";
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-30T22:00:00-03:00"));
    try {
      expect(urgencia("2026-09-30", "open")).toBe("hoje");
      expect(urgencia("2026-09-29", "open")).toBe("vencido");
    } finally {
      vi.useRealTimers();
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});

describe("ficha do título", () => {
  it("o valor da baixa já vem com o que FALTA, e não com o total", () => {
    // Baixa total é o caso comum. Obrigar a redigitar o número é onde alguém
    // erra, e o erro sai do caixa.
    render(
      <FichaDoTitulo
        titulo={detalhe({
          settledAmount: "400.000000",
          openAmount: "600.000000",
          status: "partial",
        })}
        moeda="BRL"
        contas={CONTAS}
        bancos={[]}
        podeBaixar
        podeEstornar
      />,
    );
    expect(screen.getByLabelText(/^Valor/)).toHaveValue("600.000000");
  });

  it("não oferece baixa para título já quitado", () => {
    render(
      <FichaDoTitulo
        titulo={detalhe({
          status: "settled",
          settledAmount: "1000.000000",
          openAmount: "0.000000",
        })}
        moeda="BRL"
        contas={CONTAS}
        bancos={[]}
        podeBaixar
        podeEstornar
      />,
    );
    expect(screen.queryByRole("button", { name: /Registrar baixa/ })).not.toBeInTheDocument();
  });

  it("não oferece baixa a quem não pode lançar", () => {
    render(
      <FichaDoTitulo
        titulo={detalhe()}
        moeda="BRL"
        contas={CONTAS}
        bancos={[]}
        podeBaixar={false}
        podeEstornar={false}
      />,
    );
    expect(screen.queryByRole("button", { name: /Registrar baixa/ })).not.toBeInTheDocument();
  });

  it("a baixa já estornada não oferece estornar de novo", () => {
    const titulo = detalhe({
      settledAmount: "0.000000",
      baixas: [
        {
          id: "01a0-baixa",
          kind: "settlement",
          settlementDate: "2026-08-10",
          amount: "400.000000",
          discount: "0",
          interest: "0",
          entryId: "01a0-e1",
          notes: null,
          reversesId: null,
        },
        {
          id: "01a0-estorno",
          kind: "reversal",
          settlementDate: "2026-08-12",
          amount: "400.000000",
          discount: "0",
          interest: "0",
          entryId: "01a0-e2",
          notes: "engano",
          reversesId: "01a0-baixa",
        },
      ],
    });
    render(
      <FichaDoTitulo
        titulo={titulo}
        moeda="BRL"
        contas={CONTAS}
        bancos={[]}
        podeBaixar
        podeEstornar
      />,
    );
    // Duas linhas no histórico, e nenhum botão de estornar: a original já foi.
    expect(screen.getByText("Estorno")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Estornar" })).not.toBeInTheDocument();
  });

  it("só oferece cancelar quando não há nada baixado", () => {
    const { unmount } = render(
      <FichaDoTitulo
        titulo={detalhe({ settledAmount: "100.000000" })}
        moeda="BRL"
        contas={CONTAS}
        bancos={[]}
        podeBaixar
        podeEstornar
      />,
    );
    expect(screen.queryByRole("button", { name: /Cancelar título/ })).not.toBeInTheDocument();
    unmount();

    render(
      <FichaDoTitulo
        titulo={detalhe()}
        moeda="BRL"
        contas={CONTAS}
        bancos={[]}
        podeBaixar
        podeEstornar
      />,
    );
    expect(screen.getByRole("button", { name: /Cancelar título/ })).toBeInTheDocument();
  });

  it("a conta SINTÉTICA não aparece para escolher: lançar nela soma em dobro", () => {
    render(
      <FichaDoTitulo
        titulo={detalhe()}
        moeda="BRL"
        contas={CONTAS}
        bancos={[]}
        podeBaixar
        podeEstornar
      />,
    );
    const seletor = screen.getByLabelText(/Ou conta contábil/);
    expect(seletor).toHaveTextContent("1.01");
    expect(seletor).not.toHaveTextContent("Despesas");
  });
});

describe("ações", () => {
  it("a baixa manda desconto e juros só quando preenchidos", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("documentId", "01a0-titulo");
    dados.set("settlementDate", "2026-08-20");
    dados.set("amount", "600.00");
    dados.set("discount", "");
    dados.set("bankAccountId", "01a0-banco");

    await baixarTitulo(ESTADO_INICIAL, dados);

    const [, opcoes] = chamarApi.mock.calls[0]!;
    const corpo = (opcoes as { body: Record<string, unknown> }).body;
    expect(corpo.amount).toBe("600.00");
    // Campo vazio vira AUSENTE, e não string vazia: a API recusaria "" como
    // valor decimal, e a pessoa veria um erro num campo que não preencheu.
    expect(corpo.discount).toBeUndefined();
    expect(corpo.bankAccountId).toBe("01a0-banco");
  });

  it("o lançamento recusa uma perna só antes de ir à API", async () => {
    const dados = new FormData();
    dados.set("branchId", "01a0-matriz");
    dados.set("entryDate", "2026-08-01");
    dados.append("lines.accountId", "01a0-caixa");
    dados.append("lines.side", "debit");
    dados.append("lines.amount", "100.00");

    const estado = await lancarNoRazao(ESTADO_INICIAL, dados);

    expect(estado.ok).toBe(false);
    expect(estado.mensagem).toMatch(/débito e um crédito/i);
    // Nem chegou a chamar a API: a mensagem é melhor do lado de cá.
    expect(chamarApi).not.toHaveBeenCalled();
  });

  it("o lançamento descarta a linha em branco do fim", async () => {
    chamarApi.mockResolvedValueOnce({ ok: true, data: { id: "01a0-lanc" } });
    const dados = new FormData();
    dados.set("branchId", "01a0-matriz");
    dados.set("entryDate", "2026-08-01");
    for (const [conta, lado, valor] of [
      ["01a0-caixa", "debit", "100.00"],
      ["01a0-receita", "credit", "100.00"],
      ["", "debit", ""],
    ] as const) {
      dados.append("lines.accountId", conta);
      dados.append("lines.side", lado);
      dados.append("lines.amount", valor);
    }

    await lancarNoRazao(ESTADO_INICIAL, dados);

    const [, opcoes] = chamarApi.mock.calls[0]!;
    const corpo = (opcoes as { body: { lines: unknown[] } }).body;
    expect(corpo.lines).toHaveLength(2);
  });
});
