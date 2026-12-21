import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * Telas de cliente e fornecedor.
 *
 * O que estes casos protegem nao e o desenho: e o que a tela PROMETE. Um
 * cadastro de parceiro errado so aparece meses depois, quando a nota e recusada
 * - e ai ninguem lembra de onde aquele cliente veio.
 */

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
const redirecionou = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/parceiros",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  // O `redirect` de verdade lanca uma excecao de controle do Next, que aqui
  // pararia o caso antes das asserticoes. O dublê registra o destino.
  redirect: (destino: string) => redirecionou(destino),
}));

const { ListaDeParceiros } = await import("./lista");
const { FormularioDeParceiro } = await import("./formulario");
const { criarParceiro, atualizarParceiro, removerParceiro } = await import("./acoes");
import type { Endereco, ParceiroResumo } from "./tipos";

const PADARIA: ParceiroResumo = {
  id: "01a0-padaria",
  roles: ["customer", "supplier"],
  personType: "company",
  legalName: "Padaria Central LTDA",
  tradeName: "Padaria Central",
  document: "11222333000181",
  email: null,
  phone: "(11) 3333-4444",
  isActive: true,
};

const lista = (over: Partial<Parameters<typeof ListaDeParceiros>[0]> = {}) =>
  render(
    <ListaDeParceiros
      parceiros={[PADARIA]}
      total={1}
      page={1}
      pageSize={25}
      busca=""
      papel=""
      incluirInativos={false}
      podeGerenciar
      {...over}
    />,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a listagem", () => {
  it("mostra o documento com máscara, guardando-o sem", () => {
    // O armazenamento sem pontuacao e o que faz o indice unico valer quando um
    // veio digitado com ponto e outro sem. A mascara e assunto de exibicao.
    lista();
    expect(screen.getByText("11.222.333/0001-81")).toBeInTheDocument();
  });

  it("mostra os DOIS papéis quando o cadastro é cliente e fornecedor", () => {
    // A grafica que imprime o talao e compra papel. Esconder um dos papeis faria
    // o operador cadastra-la de novo.
    lista();
    expect(screen.getByText("Cliente")).toBeInTheDocument();
    expect(screen.getByText("Fornecedor")).toBeInTheDocument();
  });

  it("distingue lista vazia por filtro de lista vazia por cadastro", () => {
    // Uma pede limpar o filtro, a outra pede criar o primeiro registro. A mesma
    // frase para as duas faz a pessoa procurar o que nao existe.
    const { unmount } = lista({ parceiros: [], total: 0 });
    expect(screen.getByText(/Nenhum cliente ou fornecedor cadastrado ainda/)).toBeInTheDocument();
    unmount();

    lista({ parceiros: [], total: 0, busca: "padaria" });
    expect(screen.getByText(/Nenhum cadastro corresponde a este filtro/)).toBeInTheDocument();
  });

  it("quem não gerencia vê a lista sem os caminhos de edição", () => {
    lista({ podeGerenciar: false });
    expect(screen.getByText("Padaria Central LTDA")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Editar" })).not.toBeInTheDocument();
  });

  it("o filtro vai na URL, e funciona sem JavaScript", () => {
    // `method="get"` de proposito: a rede da loja cai, e o operador continua
    // tendo cliente na frente dele. E o link do filtro pode ser mandado ao colega.
    lista();
    const formulario = document.querySelector("form[method='get']");
    expect(formulario).not.toBeNull();
    // Os campos precisam ter `name`: sem ele, o navegador nao os poe na URL e o
    // formulario "funciona" enviando nada.
    expect(formulario!.querySelector("[name='search']")).not.toBeNull();
    expect(formulario!.querySelector("[name='role']")).not.toBeNull();
  });
});

describe("o formulário", () => {
  it("esconde o campo de documento para estrangeiro", async () => {
    // Exigir CPF ou CNPJ dele obrigaria a inventar um numero para conseguir
    // salvar - o que se ve em ERP brasileiro, e o que quebra na exportacao.
    render(<FormularioDeParceiro acao={async () => ({ ok: true })} />);
    expect(screen.getByLabelText(/CNPJ/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/Tipo de pessoa/), { target: { value: "foreign" } });
    });
    expect(screen.queryByLabelText(/CNPJ/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/CPF/)).not.toBeInTheDocument();
  });

  it("troca o rótulo do documento e do nome conforme o tipo de pessoa", async () => {
    render(<FormularioDeParceiro acao={async () => ({ ok: true })} />);
    expect(screen.getByLabelText(/Razão social/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText(/Tipo de pessoa/), {
        target: { value: "individual" },
      });
    });
    expect(screen.getByLabelText(/Nome completo/)).toBeInTheDocument();
    expect(screen.getByLabelText(/CPF/)).toBeInTheDocument();
  });

  it("remover um endereço do meio remove AQUELE, e não desloca o que foi digitado", async () => {
    // As linhas sao campos nao controlados: o valor mora no DOM. Com
    // `key={indice}`, remover a do meio faz o React reaproveitar o no da
    // seguinte, e o que a pessoa digitou fica uma posicao acima. Como o serviço
    // SUBSTITUI a lista inteira, o endereço apagado no banco não é o que ela
    // removeu - e nada na tela avisa.
    render(
      <FormularioDeParceiro
        parceiro={comEnderecos([
          { street: "Rua A", city: "São Paulo", state: "SP" },
          { street: "Rua B", city: "São Paulo", state: "SP" },
          { street: "Rua C", city: "São Paulo", state: "SP" },
        ])}
        acao={async () => ({ ok: true })}
      />,
    );

    // Digitar e o que "suja" o campo: sem isso o DOM ainda seguiria o valor
    // padrao e o defeito passaria despercebido - como passou.
    const logradouros = () => screen.getAllByLabelText(/Logradouro/) as HTMLInputElement[];
    await act(async () => {
      fireEvent.change(logradouros()[1]!, { target: { value: "Rua B corrigida" } });
    });

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Remover este endereço/ })[1]!);
    });

    expect(logradouros().map((i) => i.value)).toEqual(["Rua A", "Rua C"]);
  });

  it("remover um endereço não move a marca de padrão para outro", async () => {
    // Com o padrao guardado por indice, apagar o primeiro endereço promovia o
    // de baixo a padrão sem ninguém ter tocado nele - e a nota sai para o
    // endereço errado.
    render(
      <FormularioDeParceiro
        parceiro={comEnderecos([
          { street: "Rua A", city: "São Paulo", state: "SP" },
          { street: "Rua B", city: "São Paulo", state: "SP", isDefault: true },
        ])}
        acao={async () => ({ ok: true })}
      />,
    );

    const marcados = () =>
      (screen.getAllByLabelText(/Padrão/) as HTMLInputElement[]).map((r) => r.checked);
    expect(marcados()).toEqual([false, true]);

    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: /Remover este endereço/ })[0]!);
    });

    // Sobrou a Rua B, que era e continua sendo o padrão.
    expect(screen.getAllByLabelText(/Logradouro/)).toHaveLength(1);
    expect(marcados()).toEqual([true]);
  });

  it("o endereço padrão é um RADIO, não uma caixa", () => {
    // Duas caixas marcadas seriam recusadas pelo banco, e a recusa chegaria
    // depois de a pessoa preencher tudo.
    render(<FormularioDeParceiro acao={async () => ({ ok: true })} />);
    const padrao = screen.getByLabelText(/Padrão/);
    expect(padrao).toHaveAttribute("type", "radio");
  });
});

describe("as ações", () => {
  it("recusa CNPJ inválido sem ir à rede", async () => {
    // A validacao acontece nos dois lados: aqui evita a ida a rede, la e a que
    // vale. O que nao pode e a tela aceitar o que a API recusa.
    const dados = new FormData();
    dados.append("roles", "customer");
    dados.set("personType", "company");
    dados.set("legalName", "Padaria Central LTDA");
    dados.set("document", "11.222.333/0001-82");

    const estado = await criarParceiro({ ok: true }, dados);

    expect(chamarApi).not.toHaveBeenCalled();
    expect(estado.ok).toBe(false);
    expect(estado.campos?.document).toMatch(/CNPJ/);
  });

  it("aceita o CNPJ alfanumérico e manda para a API sem pontuação", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { id: "01a0-novo" } });
    const dados = new FormData();
    dados.append("roles", "customer");
    dados.set("personType", "company");
    dados.set("legalName", "Empresa Nova");
    dados.set("document", "12.ABC.345/01DE-35");

    await criarParceiro({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith(
      "/registry/partners",
      expect.objectContaining({
        method: "POST",
        body: expect.objectContaining({ document: "12.ABC.345/01DE-35" }),
      }),
    );
  });

  it("depois de cadastrar, vai para a ficha do que foi criado", async () => {
    // Ficar no formulario produz o pior desfecho possivel de um cadastro: os
    // campos limpos e uma mensagem verde em cima, que le como "nao salvou" para
    // quem nao esta lendo a mensagem com atencao.
    chamarApi.mockResolvedValue({ ok: true, data: { id: "01a0-novo" } });
    const dados = new FormData();
    dados.append("roles", "customer");
    dados.set("personType", "company");
    dados.set("legalName", "Empresa Nova");

    await criarParceiro({ ok: true }, dados);

    expect(redirecionou).toHaveBeenCalledWith("/parceiros/01a0-novo");
  });

  it("nao redireciona quando a API recusa", async () => {
    // Sair da tela levaria embora o que a pessoa digitou, e a correcao teria de
    // comecar do zero.
    chamarApi.mockResolvedValue({
      ok: false,
      error: { code: "CONFLICT", message: "Já existe", details: [], traceId: "t-1" },
    });
    const dados = new FormData();
    dados.append("roles", "customer");
    dados.set("personType", "company");
    dados.set("legalName", "Empresa Nova");

    const estado = await criarParceiro({ ok: true }, dados);

    expect(redirecionou).not.toHaveBeenCalled();
    expect(estado.ok).toBe(false);
  });

  it("não envia a linha de endereço em branco que a tela sempre oferece", async () => {
    // Enviar faria o formulario recusar por "logradouro obrigatorio" um campo
    // que ninguem quis preencher.
    chamarApi.mockResolvedValue({ ok: true, data: { id: "01a0-novo" } });
    const dados = new FormData();
    dados.append("roles", "customer");
    dados.set("personType", "company");
    dados.set("legalName", "Empresa Nova");
    dados.append("addresses.street", "");
    dados.append("addresses.city", "");
    dados.append("addresses.state", "");

    await criarParceiro({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith(
      "/registry/partners",
      expect.objectContaining({ body: expect.objectContaining({ addresses: [] }) }),
    );
  });

  it("recusa parceiro sem papel nenhum", async () => {
    const dados = new FormData();
    dados.set("personType", "company");
    dados.set("legalName", "Nem cliente nem fornecedor");

    const estado = await criarParceiro({ ok: true }, dados);

    expect(chamarApi).not.toHaveBeenCalled();
    expect(estado.campos?.roles).toBeTruthy();
  });

  it("o erro de um endereço marca AQUELE endereço, e não o documento", async () => {
    // Sem o caminho inteiro no campo, a tela marcaria o campo errado - e a
    // pessoa corrigiria o que estava certo.
    const dados = new FormData();
    dados.append("roles", "customer");
    dados.set("personType", "company");
    dados.set("legalName", "Empresa Nova");
    dados.append("addresses.street", "Rua sem cidade");
    dados.append("addresses.city", "");
    dados.append("addresses.state", "SP");

    const estado = await criarParceiro({ ok: true }, dados);

    expect(estado.ok).toBe(false);
    expect(Object.keys(estado.campos ?? {})).toContain("addresses.0.city");
  });

  it("editar manda PATCH com o id na rota", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: {} });
    const dados = new FormData();
    dados.set("partnerId", "01a0-padaria");
    dados.append("roles", "customer");
    dados.set("personType", "company");
    dados.set("legalName", "Padaria Central LTDA");

    await atualizarParceiro({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith(
      "/registry/partners/01a0-padaria",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("remover diz que o histórico continua", async () => {
    // E a primeira pergunta de quem vai clicar, e a resposta errada faz o
    // operador nunca clicar - ou clicar achando que apaga tudo.
    chamarApi.mockResolvedValue({ ok: true, data: undefined });
    const dados = new FormData();
    dados.set("partnerId", "01a0-padaria");

    const estado = await removerParceiro({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith("/registry/partners/01a0-padaria", {
      method: "DELETE",
    });
    expect(estado.mensagem).toMatch(/histórico/i);
  });
});

/** Um parceiro so com o que estes casos precisam: a lista de enderecos. */
function comEnderecos(enderecos: readonly Partial<Endereco>[]): import("./tipos").ParceiroDetalhe {
  return {
    ...PADARIA,
    stateRegistration: null,
    municipalRegistration: null,
    icmsTaxpayer: "not_contributor",
    priceTableId: null,
    notes: null,
    contacts: [],
    addresses: enderecos.map((e) => ({
      kind: "main",
      street: "",
      city: "",
      state: "SP",
      country: "BR",
      isDefault: false,
      ...e,
    })),
  };
}
