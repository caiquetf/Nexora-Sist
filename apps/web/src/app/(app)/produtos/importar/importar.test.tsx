import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

/**
 * Assistente de importacao.
 *
 * O que estes casos protegem: gravar exigir ser escolhido, o mapeamento vazio
 * nao virar coluna vazia, e o relatorio dizer o que fazer em vez de so contar
 * erros.
 */

const chamarApi = vi.fn();
const revalidatePath = vi.fn();

vi.mock("../../../../lib/acoes", async (original) => ({
  ...(await original<typeof import("../../../../lib/acoes")>()),
  chamarApi: (...a: unknown[]) => chamarApi(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: React.ReactNode }) => <a {...props}>{children}</a>,
}));

const { AssistenteDeImportacao, Relatorio } = await import("./assistente");
const { importar, lerArquivo } = await import("./acoes");

const RESULTADO = {
  ensaio: true,
  linhas: 3,
  criados: 2,
  atualizados: 0,
  recusados: 1,
  erros: [{ linha: 3, coluna: "sku", mensagem: "código vazio" }],
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a leitura do arquivo", () => {
  it("recusa arquivo vazio sem ir à rede", async () => {
    const dados = new FormData();
    dados.set("content", "   \n ");
    const estado = await lerArquivo({ ok: true }, dados);
    expect(chamarApi).not.toHaveBeenCalled();
    expect(estado.ok).toBe(false);
  });

  it("guarda o conteúdo para o passo seguinte, sem pedir o arquivo de novo", async () => {
    chamarApi.mockResolvedValue({
      ok: true,
      data: { separador: ";", colunas: ["codigo"], amostra: [], linhas: 1, sugestao: {} },
    });
    const dados = new FormData();
    dados.set("content", "codigo\nP1\n");

    const estado = await lerArquivo({ ok: true }, dados);

    // Byte a byte: aparar levaria junto o BOM do Excel e um espaco legitimo no
    // comeco da primeira coluna.
    expect(estado.conteudo).toBe("codigo\nP1\n");
    expect(estado.previa?.separador).toBe(";");
  });
});

describe("a importação", () => {
  it("ensaia por padrão: só grava quando a ação é gravar", async () => {
    // O caminho perigoso tem de ser escolhido. Um envio acidental - a tecla
    // Enter num campo - nao pode escrever em massa.
    chamarApi.mockResolvedValue({ ok: true, data: RESULTADO });
    const dados = new FormData();
    dados.set("content", "codigo\nP1\n");
    dados.set("map.sku", "codigo");

    await importar({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith(
      "/registry/imports/products",
      expect.objectContaining({ body: expect.objectContaining({ dryRun: true }) }),
    );
  });

  it("grava quando a ação é gravar, e revalida a lista", async () => {
    chamarApi.mockResolvedValue({ ok: true, data: { ...RESULTADO, ensaio: false } });
    const dados = new FormData();
    dados.set("content", "codigo\nP1\n");
    dados.set("map.sku", "codigo");
    dados.set("acao", "gravar");

    await importar({ ok: true }, dados);

    expect(chamarApi).toHaveBeenCalledWith(
      "/registry/imports/products",
      expect.objectContaining({ body: expect.objectContaining({ dryRun: false }) }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/produtos");
  });

  it("não manda campo que ficou em '— não importar —'", async () => {
    // Mandar chave vazia faria a API recusar por "coluna vazia" um campo que
    // ninguem quis usar.
    chamarApi.mockResolvedValue({ ok: true, data: RESULTADO });
    const dados = new FormData();
    dados.set("content", "codigo\nP1\n");
    dados.set("map.sku", "codigo");
    dados.set("map.name", "");
    dados.set("map.barcode", "");

    await importar({ ok: true }, dados);

    const corpo = chamarApi.mock.calls[0]![1].body as { mapping: Record<string, string> };
    expect(corpo.mapping).toEqual({ sku: "codigo" });
  });

  it("avisa quando o conteúdo se perdeu, em vez de mandar vazio", async () => {
    const estado = await importar({ ok: true }, new FormData());
    expect(chamarApi).not.toHaveBeenCalled();
    expect(estado.mensagem).toMatch(/se perdeu/i);
  });

  it("a mensagem do ensaio diz que nada foi gravado", async () => {
    // E a pergunta de quem clicou: "isso ja valeu?".
    chamarApi.mockResolvedValue({ ok: true, data: RESULTADO });
    const dados = new FormData();
    dados.set("content", "codigo\nP1\n");
    dados.set("map.sku", "codigo");

    const estado = await importar({ ok: true }, dados);

    expect(estado.mensagem).toMatch(/nada foi gravado/i);
  });
});

describe("a tela", () => {
  it("começa pedindo o arquivo, e não mostra mapeamento antes dele", () => {
    // Mandar arquivo e mapeamento de uma vez obrigaria a pessoa a adivinhar os
    // nomes das colunas do proprio arquivo antes de ver qualquer coisa.
    render(<AssistenteDeImportacao />);
    expect(screen.getByText("1. O arquivo")).toBeInTheDocument();
    expect(screen.queryByText("2. As colunas")).not.toBeInTheDocument();
  });

  it("o botão de ler começa desabilitado", () => {
    render(<AssistenteDeImportacao />);
    expect(screen.getByRole("button", { name: "Ler arquivo" })).toBeDisabled();
  });

  it("o relatório diz quais categorias o ensaio criaria, e quais a importação criou", () => {
    const { rerender } = render(
      <Relatorio resultado={{ ...RESULTADO, categoriasCriadas: ["VELAS", "IMAGENS"] }} />,
    );
    expect(
      screen.getByText(/Categorias que serão criadas \(\s*2\): VELAS, IMAGENS/),
    ).toBeInTheDocument();
    rerender(
      <Relatorio resultado={{ ...RESULTADO, ensaio: false, categoriasCriadas: ["VELAS"] }} />,
    );
    expect(screen.getByText(/Categorias criadas \(\s*1\): VELAS/)).toBeInTheDocument();
    // Sem categoria nova (ou API antiga, sem o campo), nada a dizer.
    rerender(<Relatorio resultado={RESULTADO} />);
    expect(screen.queryByText(/Categorias/)).toBeNull();
  });

  it("diz que o separador é descoberto sozinho", () => {
    // Exigir que o cliente informe o separador do proprio arquivo e o tipo de
    // pergunta que ele nao sabe responder - e que faz a importacao parar ali.
    render(<AssistenteDeImportacao />);
    expect(screen.getByText(/separador é descoberto sozinho/i)).toBeInTheDocument();
  });
});
