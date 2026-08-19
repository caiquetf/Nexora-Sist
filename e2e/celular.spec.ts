import { expect, test } from "@playwright/test";
import { culpadoDoTransbordo, entrar, rolaDeLado } from "./apoio";

/**
 * O criterio de saida da Fase 4: operavel em 360px sem rolagem horizontal.
 *
 * 360px e a largura de um Android de entrada - o aparelho do balcao e do
 * deposito, e nao o telefone de quem escreve o codigo. Rolagem horizontal num
 * sistema de gestao nao e feiura: e o cabecalho da coluna saindo da tela
 * enquanto alguem confere um numero.
 *
 * A verificacao compara a largura do documento com a da janela. E a definicao
 * literal do criterio, e a unica que nao depende de alguem olhar.
 */

const TELAS = [
  { nome: "entrada", caminho: "/entrar", precisaDeSessao: false },
  { nome: "inicio", caminho: "/", precisaDeSessao: true },
  { nome: "usuarios", caminho: "/usuarios", precisaDeSessao: true },
  { nome: "novo usuario", caminho: "/usuarios/novo", precisaDeSessao: true },
  { nome: "empresa e filiais", caminho: "/empresa", precisaDeSessao: true },
  { nome: "nova filial", caminho: "/empresa/filiais/nova", precisaDeSessao: true },
  { nome: "permissoes", caminho: "/permissoes", precisaDeSessao: true },
  { nome: "auditoria", caminho: "/auditoria", precisaDeSessao: true },
  { nome: "licenca", caminho: "/licenca", precisaDeSessao: true },
] as const;

for (const tela of TELAS) {
  test(`${tela.nome} nao rola de lado em 360px`, async ({ page }) => {
    if (tela.precisaDeSessao) await entrar(page);
    await page.goto(tela.caminho);
    await page.waitForLoadState("networkidle");

    const transbordou = await rolaDeLado(page);
    // O erro nomeia o elemento culpado: "alguma coisa transbordou" custa meia
    // hora de procura numa tela com cem elementos.
    expect(transbordou, `transbordou em ${await culpadoDoTransbordo(page)}`).toBe(false);
  });
}

test("a gaveta de navegacao abre e fecha no celular", async ({ page }) => {
  await entrar(page);
  await page.goto("/");

  // Abaixo de 1024px a navegacao vive numa gaveta: os itens nao cabem lado a
  // lado com a marca e a conta.
  const botao = page.getByRole("button", { name: /menu|navega/i }).first();
  await expect(botao).toBeVisible();
  await botao.click();

  const menu = page.getByRole("navigation").filter({ hasText: "Usuarios" });
  await expect(menu.getByRole("link", { name: "Usuarios" })).toBeVisible();
  // Com a gaveta ABERTA tambem nao pode rolar de lado - e o momento em que
  // mais elementos disputam a largura.
  expect(await rolaDeLado(page), `transbordou em ${await culpadoDoTransbordo(page)}`).toBe(false);

  await menu.getByRole("link", { name: "Usuarios" }).click();
  await expect(page).toHaveURL(/\/usuarios/);
});

test("a listagem vira lista, e nao tabela rolando de lado", async ({ page }) => {
  await entrar(page);
  await page.goto("/usuarios");

  // A tabela existe no documento mas esta escondida por CSS abaixo de `md`;
  // o que a pessoa ve e a lista de cartoes, com rotulo e valor.
  await expect(page.getByRole("table")).toBeHidden();
  await expect(page.getByRole("list").filter({ hasText: "@" }).first()).toBeVisible();
});

test("o alvo de toque tem tamanho de dedo", async ({ page }) => {
  await entrar(page);
  await page.goto("/usuarios/novo");

  // Abaixo de 44px o dedo erra - e num cadastro de ERP errar o campo significa
  // digitar no lugar errado sem perceber.
  for (const nome of ["Nome", "E-mail", "Senha"]) {
    const caixa = await page.getByLabel(nome, { exact: false }).first().boundingBox();
    expect(caixa!.height, `campo ${nome}`).toBeGreaterThanOrEqual(44);
  }
  const botao = await page.getByRole("button", { name: "Criar usuario" }).boundingBox();
  expect(botao!.height).toBeGreaterThanOrEqual(44);
});
