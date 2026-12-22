import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

/**
 * A Central de Licencas na tela.
 *
 * O que importa provar aqui, abaixo do navegador real: o valor digitado com
 * virgula chega com ponto, "dez" nao vira NaN calado, a chave publica escolhida
 * por engano e recusada, e a assinatura feita pelo WebCrypto confere com a
 * chave publica - no mesmo formato que o verificador do cliente le.
 */

const chamarApi = vi.fn();
const redirect = vi.fn();

vi.mock("../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (...a: unknown[]) => redirect(...a),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/central",
  useSearchParams: () => new URLSearchParams(),
}));

const acoes = await import("./acoes");
const tipos = await import("./tipos");
const chave = await import("./chave");
const { TabelaDeCobrancas, FormPlano, Recolhivel } = await import("./formularios");
const { EmitirLicenca, HistoricoDeLicencas } = await import("./emitir");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  chave.esquecerChave();
});

function form(campos: Record<string, string | string[]>): FormData {
  const dados = new FormData();
  for (const [k, v] of Object.entries(campos)) {
    for (const item of Array.isArray(v) ? v : [v]) dados.append(k, item);
  }
  return dados;
}

const OK = (data: unknown = {}) => ({ ok: true, data });
const ERRO = (message: string) => ({
  ok: false,
  error: { code: "X", message, details: [], traceId: "t" },
});

describe("acoes", () => {
  it("valor com virgula chega com ponto, e milhar com ponto sai", async () => {
    chamarApi.mockResolvedValue(OK());
    await acoes.criarCobranca(
      { ok: false },
      form({
        clientId: "c",
        description: "Mensalidade",
        amount: "1.299,90",
        dueDate: "2026-03-10",
      }),
    );
    expect(chamarApi.mock.calls[0]![1].body.amount).toBe("1299.90");
  });

  it("limite 'dez' e recusado aqui, sem ir a API", async () => {
    const r = await acoes.salvarPlano(
      { ok: false },
      form({ name: "X", termMonths: "1", maxUsers: "dez" }),
    );
    expect(r.ok).toBe(false);
    expect(r.campos?.maxUsers).toMatch(/inteiro/);
    expect(chamarApi).not.toHaveBeenCalled();
  });

  it("plano sem prazo e recusado aqui", async () => {
    const r = await acoes.salvarPlano({ ok: false }, form({ name: "X", termMonths: "" }));
    expect(r.campos?.termMonths).toMatch(/meses/);
  });

  it("plano manda modulos marcados e limites vazios como ilimitados", async () => {
    chamarApi.mockResolvedValue(OK());
    const r = await acoes.salvarPlano(
      { ok: false },
      form({
        name: "Completo",
        edition: "enterprise",
        billingModel: "perpetual",
        modules: ["registry", "sales"],
        termMonths: "12",
        price: "1.500,00",
        maxUsers: "",
      }),
    );
    expect(r.ok).toBe(true);
    const corpo = chamarApi.mock.calls[0]![1].body;
    expect(corpo.modules).toEqual(["registry", "sales"]);
    expect(corpo.maxUsers).toBeNull();
    expect(corpo.price).toBe("1500.00");
  });

  it("cliente novo abre a ficha dele", async () => {
    chamarApi.mockResolvedValue(OK({ id: "novo-id" }));
    await acoes.salvarCliente({ ok: false }, form({ name: "Loja", document: "1" }));
    expect(redirect).toHaveBeenCalledWith("/central/clientes/novo-id");
  });

  it("recusa da API vira mensagem, e nao excecao", async () => {
    chamarApi.mockResolvedValue(ERRO("Esta cobrança já está paga."));
    const r = await acoes.pagarCobranca(
      { ok: false },
      form({ id: "x", paidOn: "2026-01-01", paidAmount: "10", paymentMethod: "pix" }),
    );
    expect(r).toMatchObject({ ok: false, mensagem: "Esta cobrança já está paga." });
    expect(await acoes.prepararLicenca("i", null)).toEqual({
      ok: false,
      mensagem: "Esta cobrança já está paga.",
    });
  });
});

describe("rotulos", () => {
  it("validade diz o que a licenca libera", () => {
    expect(tipos.validade(null)).toBe("Nenhuma licença emitida");
    expect(
      tipos.validade({
        billingModel: "subscription",
        validUntil: "2027-03-10T23:59:59.000Z",
      } as never),
    ).toBe("Assinatura até 10/03/2027");
    expect(
      tipos.validade({
        billingModel: "perpetual",
        maintenanceUntil: "2027-03-10T23:59:59.000Z",
      } as never),
    ).toBe("Perpétua, manutenção até 10/03/2027");
  });

  it("prazo, limite e a mensagem do WhatsApp", () => {
    expect(tipos.prazo({ billingModel: "subscription", termMonths: 1 })).toBe(
      "cada pagamento cobre 1 mês",
    );
    expect(tipos.prazo({ billingModel: "perpetual", termMonths: 12 })).toBe(
      "12 meses de manutenção",
    );
    expect(tipos.limite(null)).toBe("ilimitado");
    expect(tipos.mensagemParaOCliente("abc.def")).toContain("abc.def");
    expect(tipos.data("2026-02-30-lixo")).toBe("—");
  });

  it("recusa de modulo e de permissao viram conversa certa", () => {
    expect(tipos.mensagemDeRecusa("MODULE_NOT_ACTIVE", "")).toMatch(/Módulos/);
    expect(tipos.mensagemDeRecusa("MODULE_NOT_LICENSED", "")).toMatch(/licença/);
    expect(tipos.mensagemDeRecusa("PERMISSION_DENIED", "")).toMatch(/permissão/);
    expect(tipos.mensagemDeRecusa("OUTRO", "texto")).toBe("texto");
  });
});

describe("a chave no navegador", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pemPrivado = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const pemPublico = publicKey.export({ type: "spki", format: "pem" }).toString();
  const arquivo = (texto: string, nome = "chave.pem") =>
    new File([texto], nome, { type: "application/x-pem-file" });

  it("recusa a chave PUBLICA com a frase certa", async () => {
    await expect(chave.carregarChave(arquivo(pemPublico))).rejects.toThrow(/chave PÚBLICA/);
    expect(chave.chaveCarregada()).toBeNull();
  });

  it("recusa arquivo que nao e chave", async () => {
    await expect(chave.carregarChave(arquivo("ola"))).rejects.toThrow(/não é uma chave/);
  });

  it("assina no formato que o verificador do cliente le", async () => {
    await chave.carregarChave(arquivo(pemPrivado, "chave-privada-NAO-COMPARTILHE.pem"));
    expect(chave.chaveCarregada()).toBe("chave-privada-NAO-COMPARTILHE.pem");
    const segmento = Buffer.from('{"license_id":"L"}').toString("base64url");
    const envelope = await chave.assinar(segmento);
    const [s, a] = envelope.split(".");
    expect(s).toBe(segmento);
    expect(verify(null, Buffer.from(s!), publicKey, Buffer.from(a!, "base64url"))).toBe(true);
  });

  it("sem chave nao assina", async () => {
    await expect(chave.assinar("x")).rejects.toThrow(/Carregue a chave/);
  });
});

const COBRANCA = {
  id: "c1",
  clientId: "cl",
  clientName: "Nova Luz",
  installationId: null,
  installationCode: "NXR-2XCW-5X10-2FDC",
  description: "Mensalidade",
  amount: "99.900000",
  dueDate: "2026-03-10",
  paidOn: null,
  paidAmount: null,
  paymentMethod: null,
  canceledAt: null,
  cancelReason: null,
  notes: null,
  status: "overdue" as const,
};

describe("componentes", () => {
  it("a tabela mostra situacao e abre a baixa so para quem pode", () => {
    const { rerender } = render(
      <TabelaDeCobrancas
        cobrancas={[
          COBRANCA,
          {
            ...COBRANCA,
            id: "c2",
            status: "paid",
            paidOn: "2026-03-11",
            paidAmount: "99.9",
            paymentMethod: "pix",
          },
        ]}
        podeMexer
      />,
    );
    expect(screen.getAllByText("Vencida").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Paga").length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Recebi" })[0]!);
    expect(screen.getAllByLabelText("Valor recebido")[0]).toHaveValue("99.9");
    expect(screen.getAllByRole("button", { name: "Desfazer pagamento" }).length).toBeGreaterThan(0);

    rerender(<TabelaDeCobrancas cobrancas={[COBRANCA]} podeMexer={false} />);
    expect(screen.queryByRole("button", { name: "Recebi" })).toBeNull();
  });

  it("plano perpetuo avisa a regra da edicao e pede meses de manutencao", () => {
    render(<FormPlano modulos={[{ id: "registry", name: "Cadastros" }]} />);
    fireEvent.change(screen.getByLabelText("Tipo"), { target: { value: "perpetual" } });
    expect(screen.getByText(/só Business ou Enterprise/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Meses de manutenção/)).toBeInTheDocument();
    // Modulo marcado por padrao: plano novo vende tudo ate alguem desmarcar.
    expect(screen.getByRole("checkbox", { name: "Cadastros" })).toBeChecked();
  });

  it("o bloco recolhivel guarda o proprio estado", () => {
    render(
      <Recolhivel titulo="Novo" aberto>
        <p>dentro</p>
      </Recolhivel>,
    );
    expect(screen.getByText("Novo").closest("details")).toHaveAttribute("open");
  });

  it("emitir mostra o conteudo ANTES de pedir a chave", async () => {
    chamarApi.mockResolvedValue(
      OK({
        segment: "seg",
        planId: "p1",
        payload: {
          edition: "professional",
          billing_model: "subscription",
          modules: ["registry"],
          limits: { users: 3, branches: null, companies: null },
          valid_until: "2027-03-10T23:59:59.000Z",
          grace_days: 15,
          customer: { name: "Nova Luz", document: "28.877.451/0001-20" },
        },
      }),
    );
    render(
      <EmitirLicenca
        installationId="i1"
        planos={[
          {
            id: "p1",
            name: "Mensal",
            edition: "professional",
            billingModel: "subscription",
            modules: ["registry"],
            maxUsers: 3,
            maxBranches: null,
            maxCompanies: null,
            price: "99.9",
            termMonths: 1,
            graceDays: 15,
            isActive: true,
            installationCount: 1,
          },
        ]}
        planoAtual="p1"
        modulos={[{ id: "registry", name: "Cadastros" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Preparar licença" }));
    expect(await screen.findByText(/Confira antes de assinar/)).toBeInTheDocument();
    expect(screen.getByText("Nova Luz (28.877.451/0001-20)")).toBeInTheDocument();
    expect(screen.getByText("Cadastros")).toBeInTheDocument();
    expect(screen.getByText(/3 usuários · ilimitado filiais/)).toBeInTheDocument();
    // Sem chave carregada, assinar fica desligado.
    expect(screen.getByRole("button", { name: "Assinar e emitir" })).toBeDisabled();
  });

  it("o historico busca o texto so quando pedem para reenviar", async () => {
    chamarApi.mockResolvedValue(OK({ envelope: "abc.def" }));
    render(
      <HistoricoDeLicencas
        installationId="i1"
        nomes={{ registry: "Cadastros" }}
        licencas={[
          {
            id: "l1",
            licenseId: "LIC-1",
            edition: "professional",
            billingModel: "subscription",
            modules: ["registry"],
            validUntil: "2027-03-10T23:59:59.000Z",
            perpetualSince: null,
            maintenanceUntil: null,
            graceDays: 15,
            issuedAt: "2026-03-10T15:00:00.000Z",
            planName: "Mensal",
          },
        ]}
      />,
    );
    expect(chamarApi).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reenviar ao cliente" }));
    expect(
      await screen.findByRole("button", { name: "Copiar mensagem para o WhatsApp" }),
    ).toBeInTheDocument();
  });
});
