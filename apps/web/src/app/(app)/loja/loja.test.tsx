import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ESTADOS_DO_PEDIDO, MOTIVOS_DE_RECUSA } from "@nexora/module-ecommerce/contracts";
import { ESTADO_INICIAL } from "../../../lib/formulario";
import { ListaDePedidos } from "./lista";
import {
  ROTULO_DA_SITUACAO,
  ROTULO_DO_MOTIVO,
  SITUACOES,
  TOM_DA_SITUACAO,
  dataHora,
  dinheiro,
  quantidade,
  type PedidoNaLista,
} from "./tipos";
import { mensagemDeRecusa } from "./recusa";

const chamarApi = vi.fn();
const revalidatePath = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const { AcoesDoPedido } = await import("./[orderId]/acoes-do-pedido");
type ClienteDoCadastro = { readonly id: string; readonly nome: string };
const { aceitar, recusar, cancelar } = await import("./acoes");

afterEach(cleanup);
beforeEach(() => {
  chamarApi.mockReset();
  revalidatePath.mockReset();
  chamarApi.mockResolvedValue({ ok: true, data: { id: "p1" } });
});

/** O `FormData` que o `<form>` enviaria. */
function form(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [chave, valor] of Object.entries(campos)) dados.set(chave, valor);
  return dados;
}

const PEDIDO: PedidoNaLista = {
  id: "p1",
  channelId: "c1",
  externalId: "ML-9988",
  externalNumber: "9988",
  status: "recebido",
  customerName: "Maria Oliveira",
  total: "189.900000",
  divergent: false,
  placedAt: "2026-03-10T12:00:00.000Z",
  saleId: null,
};

const CLIENTES: readonly ClienteDoCadastro[] = [
  { id: "cli-1", nome: "Maria Oliveira" },
  { id: "cli-2", nome: "João Souza" },
];

const acoes = {
  aceitar: vi.fn(async () => ESTADO_INICIAL),
  recusar: vi.fn(async () => ESTADO_INICIAL),
  cancelar: vi.fn(async () => ESTADO_INICIAL),
};

function renderAcoes(over: Partial<Parameters<typeof AcoesDoPedido>[0]> = {}) {
  return render(
    <AcoesDoPedido
      orderId="p1"
      situacao="recebido"
      podeDecidir
      clientes={CLIENTES}
      clienteSugerido={null}
      {...acoes}
      {...over}
    />,
  );
}

describe("a tela concorda com o dominio", () => {
  /**
   * A tela nao protege nada - a API tem os proprios guards -, mas ela nao pode
   * DISCORDAR deles. Estas listas vem do modulo por
   * `@nexora/module-ecommerce/contracts`; o caso existe para reprovar no dia em
   * que alguem acrescentar um estado no dominio e esquecer o rotulo aqui.
   */
  it("todo estado do dominio tem rotulo e tom na tela", () => {
    expect([...SITUACOES].sort()).toEqual([...ESTADOS_DO_PEDIDO].sort());
    for (const estado of ESTADOS_DO_PEDIDO) {
      expect(ROTULO_DA_SITUACAO[estado]).toBeTruthy();
      expect(TOM_DA_SITUACAO[estado]).toBeTruthy();
    }
  });

  it("todo motivo de recusa do dominio aparece na tela", () => {
    for (const motivo of MOTIVOS_DE_RECUSA) {
      expect(ROTULO_DO_MOTIVO[motivo]).toBeTruthy();
    }
  });

  /**
   * `recebido` e o unico estado que SEGURA ESTOQUE, e por isso ele e aviso e
   * nao neutro. Pinta-lo de cinza faria a linha mais urgente da lista - a que
   * esta tirando mercadoria da vitrine sem virar venda - parecer a mais
   * tranquila.
   */
  it("o estado que segura estoque e o unico pintado como aviso", () => {
    expect(TOM_DA_SITUACAO.recebido).toBe("aviso");
    const avisos = ESTADOS_DO_PEDIDO.filter((e) => TOM_DA_SITUACAO[e] === "aviso");
    expect(avisos).toEqual(["recebido"]);
  });
});

describe("a lista de pedidos", () => {
  it("mostra a divergencia de total NA LISTA, e nao so na ficha", () => {
    // Escondida na ficha, ela so seria vista por quem ja decidiu abrir o
    // pedido - e o pedido divergente e justamente o que alguem precisa abrir.
    render(
      <ListaDePedidos pedidos={[{ ...PEDIDO, divergent: true }]} moeda="BRL" filtrada={false} />,
    );
    expect(screen.getAllByText(/não confere/i).length).toBeGreaterThan(0);
  });

  it("nao inventa divergencia quando o total bate", () => {
    render(<ListaDePedidos pedidos={[PEDIDO]} moeda="BRL" filtrada={false} />);
    expect(screen.queryByText(/não confere/i)).toBeNull();
  });

  it("o vazio filtrado nao afirma que nao ha pedido nenhum", () => {
    // Dizer "nenhum pedido ainda" com um filtro ligado faz a pessoa acreditar
    // que a loja nao vendeu nada.
    render(<ListaDePedidos pedidos={[]} moeda="BRL" filtrada />);
    expect(screen.getByText(/nenhum pedido nesta situação/i)).toBeTruthy();
  });

  it("o vazio sem filtro explica de onde vem um pedido", () => {
    render(<ListaDePedidos pedidos={[]} moeda="BRL" filtrada={false} />);
    expect(screen.getByText(/vitrine|marketplace/i)).toBeTruthy();
  });
});

describe("as acoes do pedido", () => {
  it("avisa que o pedido esperando esta segurando estoque", () => {
    renderAcoes();
    expect(screen.getByText(/sai da vitrine/i)).toBeTruthy();
  });

  /**
   * A LISTA DE ESCOLHA PRECISA CONTER O VALOR QUE SE QUER ESCOLHER.
   *
   * Um `<select>` cujo `defaultValue` nao casa com nenhuma opcao aparece vazio,
   * e com `required` o formulario nao envia - sem dizer o que falta (CLAUDE.md,
   * defeito 3, variante de Compras). Aqui o sugerido nao esta na lista, e a
   * tela precisa cair para "escolha o cliente" em vez de travar.
   */
  it("um cliente sugerido que nao esta na lista nao trava o formulario", () => {
    renderAcoes({ clienteSugerido: "cli-que-nao-existe" });
    const select = screen.getByLabelText(/cliente do cadastro/i) as HTMLSelectElement;
    expect(select.value).toBe("");
  });

  it("um cliente sugerido que esta na lista vem escolhido", () => {
    renderAcoes({ clienteSugerido: "cli-2" });
    const select = screen.getByLabelText(/cliente do cadastro/i) as HTMLSelectElement;
    expect(select.value).toBe("cli-2");
  });

  it("todo cliente do cadastro aparece como opcao", () => {
    renderAcoes();
    for (const cliente of CLIENTES) {
      expect(screen.getByRole("option", { name: cliente.nome })).toBeTruthy();
    }
  });

  /**
   * A tela nao pode oferecer um botao que a API recusa: o operador descobriria
   * a regra por uma mensagem de erro, com o cliente esperando.
   */
  it("pedido aceito nao oferece botao nenhum, e manda para a devolucao", () => {
    renderAcoes({ situacao: "aceito" });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/devolução/i)).toBeTruthy();
    expect(screen.getByText(/Vendas/)).toBeTruthy();
  });

  it("pedido recusado nao reabre, e a tela diz isso", () => {
    renderAcoes({ situacao: "recusado" });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/não reabre/i)).toBeTruthy();
  });

  it("pedido cancelado tambem nao oferece acao", () => {
    renderAcoes({ situacao: "cancelado" });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("sem permissao, nenhum botao de decisao aparece", () => {
    renderAcoes({ podeDecidir: false });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/não tem permissão/i)).toBeTruthy();
  });

  /**
   * Recusar e cancelar terminam no mesmo lugar e sao coisas diferentes: quem
   * cancelou foi o cliente, quem recusou foi a empresa. Num marketplace as duas
   * contam em indicadores diferentes, e uma delas pune a conta.
   */
  it("separa recusar de cancelar, e explica a diferenca", () => {
    renderAcoes();
    expect(screen.getByRole("button", { name: /recusar/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /cliente desistiu/i })).toBeTruthy();
    expect(screen.getByText(/quem desistiu foi o cliente/i)).toBeTruthy();
  });

  it("o motivo da recusa comeca vazio: escolher e obrigatorio", () => {
    renderAcoes();
    const select = screen.getByLabelText(/motivo da recusa/i) as HTMLSelectElement;
    expect(select.value).toBe("");
  });
});

describe("a formatacao da tela", () => {
  it("dinheiro invalido vira travessao, e nao NaN", () => {
    // `Number.parseFloat("abc")` e `NaN`, e `NaN` atravessa toda comparacao sem
    // reclamar. Na tela ele apareceria como "R$ NaN".
    expect(dinheiro("abc", "BRL")).toBe("—");
  });

  it("quantidade nao mostra as seis casas do banco", () => {
    expect(quantidade("3.000000")).toBe("3");
  });

  it("quantidade fracionada mantem as casas que importam", () => {
    expect(quantidade("2.500000")).toBe("2,5");
  });
});

describe("as acoes de servidor", () => {
  describe("aceitar", () => {
    /**
     * O cliente vem do CADASTRO, e escolhe-lo e obrigatorio. Quem compra uma vez
     * no site nao vira cliente do ERP automaticamente - criar parceiro por
     * pedido encheria o cadastro de linhas que ninguem pediu.
     */
    it("sem cliente escolhido, nao chega a chamar a API", async () => {
      const estado = await aceitar(ESTADO_INICIAL, form({ orderId: "p1", customerId: "" }));
      expect(estado.ok).toBe(false);
      expect(estado.campos?.customerId).toBeTruthy();
      expect(chamarApi).not.toHaveBeenCalled();
    });

    it("com cliente, chama a rota de aceite com ele", async () => {
      const estado = await aceitar(ESTADO_INICIAL, form({ orderId: "p1", customerId: "cli-2" }));
      expect(estado.ok).toBe(true);
      expect(chamarApi).toHaveBeenCalledWith("/loja/orders/p1/accept", {
        method: "POST",
        body: { customerId: "cli-2" },
      });
    });

    it("o espaco em branco nao conta como cliente escolhido", async () => {
      await aceitar(ESTADO_INICIAL, form({ orderId: "p1", customerId: "   " }));
      expect(chamarApi).not.toHaveBeenCalled();
    });

    /**
     * A frase do servidor NAO e engolida: quando o aceite falha por falta de
     * estoque, ela diz QUANTO falta e o que fazer. Troca-la por um "não foi
     * possível" nosso apagaria a unica informacao acionavel.
     */
    it("devolve a frase do servidor quando ele recusa", async () => {
      chamarApi.mockResolvedValue({
        ok: false,
        error: {
          code: "CONFLICT",
          message: "Sem estoque para Camiseta: faltam 2 para atender este pedido.",
          details: [],
          traceId: "t-1",
        },
      });
      const estado = await aceitar(ESTADO_INICIAL, form({ orderId: "p1", customerId: "c" }));
      expect(estado.ok).toBe(false);
      expect(estado.mensagem).toContain("faltam 2");
    });

    it("atualiza a ficha e a fila depois de aceitar", async () => {
      await aceitar(ESTADO_INICIAL, form({ orderId: "p1", customerId: "c" }));
      expect(revalidatePath).toHaveBeenCalledWith("/loja/p1");
      expect(revalidatePath).toHaveBeenCalledWith("/loja");
    });

    it("sem pedido informado nao chama a API", async () => {
      const estado = await aceitar(ESTADO_INICIAL, form({ customerId: "c" }));
      expect(estado.ok).toBe(false);
      expect(chamarApi).not.toHaveBeenCalled();
    });
  });

  describe("recusar", () => {
    it("sem motivo, nao chega a chamar a API", async () => {
      const estado = await recusar(ESTADO_INICIAL, form({ orderId: "p1", motivo: "" }));
      expect(estado.ok).toBe(false);
      expect(estado.campos?.motivo).toBeTruthy();
      expect(chamarApi).not.toHaveBeenCalled();
    });

    it("envia motivo e observacao", async () => {
      await recusar(
        ESTADO_INICIAL,
        form({ orderId: "p1", motivo: "sem_estoque", observacao: "ultima peca quebrada" }),
      );
      expect(chamarApi).toHaveBeenCalledWith("/loja/orders/p1/refuse", {
        method: "POST",
        body: { motivo: "sem_estoque", observacao: "ultima peca quebrada" },
      });
    });

    it("observacao vazia vira nulo, e nao string vazia", async () => {
      await recusar(ESTADO_INICIAL, form({ orderId: "p1", motivo: "outro", observacao: "  " }));
      expect(chamarApi).toHaveBeenCalledWith("/loja/orders/p1/refuse", {
        method: "POST",
        body: { motivo: "outro", observacao: null },
      });
    });

    it("a mensagem de sucesso diz que a mercadoria voltou para a vitrine", async () => {
      const estado = await recusar(ESTADO_INICIAL, form({ orderId: "p1", motivo: "outro" }));
      expect(estado.mensagem).toMatch(/vitrine/i);
    });
  });

  describe("cancelar", () => {
    it("nao exige motivo: a decisao nao foi nossa", async () => {
      const estado = await cancelar(ESTADO_INICIAL, form({ orderId: "p1" }));
      expect(estado.ok).toBe(true);
      expect(chamarApi).toHaveBeenCalledWith("/loja/orders/p1/cancel", {
        method: "POST",
        body: { observacao: null },
      });
    });

    it("sem pedido informado nao chama a API", async () => {
      await cancelar(ESTADO_INICIAL, form({}));
      expect(chamarApi).not.toHaveBeenCalled();
    });
  });
});

describe("as mensagens de recusa", () => {
  /**
   * Modulo desligado, nao contratado e permissao negada sao conversas
   * diferentes: uma pede falar com quem administra a instalacao, outra e
   * assunto comercial, a terceira e permissao. Uma mensagem so mandaria a
   * pessoa bater na porta errada.
   */
  it("modulo desligado manda falar com quem administra a instalacao", () => {
    const frase = mensagemDeRecusa("MODULE_NOT_ACTIVE", "x", "os pedidos");
    expect(frase).toMatch(/não está ativo/i);
    expect(frase).toMatch(/Módulos/);
  });

  it("modulo nao contratado e assunto comercial, e nao de configuracao", () => {
    const frase = mensagemDeRecusa("MODULE_NOT_LICENSED", "x", "os pedidos");
    expect(frase).toMatch(/não está contratado/i);
    expect(frase).not.toMatch(/tela de Módulos/);
  });

  it("permissao negada nomeia o que a pessoa tentou ver", () => {
    expect(mensagemDeRecusa("PERMISSION_DENIED", "x", "os pedidos da loja")).toContain(
      "os pedidos da loja",
    );
  });

  it("erro desconhecido repassa a mensagem do servidor em vez de inventar", () => {
    expect(mensagemDeRecusa("QUALQUER_OUTRO", "o servidor disse isto", "x")).toBe(
      "o servidor disse isto",
    );
  });
});

describe("a data na tela", () => {
  it("data invalida vira travessao", () => {
    expect(dataHora("nao-e-data")).toBe("—");
  });

  it("ausencia de data vira travessao", () => {
    expect(dataHora(null)).toBe("—");
  });

  it("data valida sai no formato do Brasil", () => {
    expect(dataHora("2026-03-10T12:00:00.000Z")).toMatch(/10\/03\/2026/);
  });
});
