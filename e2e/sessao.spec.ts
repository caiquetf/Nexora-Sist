import { expect, test } from "@playwright/test";
import { entrar } from "./apoio";

/**
 * O cracha de acesso vence em minutos; quem fica mais que isso numa tela e
 * clica em salvar nao pode perder o que digitou.
 *
 * Antes, o portao desviava a Server Action para /session/refresh e a tela caia
 * em "Application error" - foi o que aconteceu ao cadastrar a loja na Central.
 * Aqui o vencimento e simulado tirando o cookie de acesso e deixando so o de
 * renovacao, que e exatamente o estado do navegador depois de quinze minutos.
 */

async function vencerOAcesso(page: import("@playwright/test").Page): Promise<void> {
  const todos = await page.context().cookies();
  await page.context().clearCookies();
  await page.context().addCookies(todos.filter((c) => c.name !== "nx_at"));
}

test("salvar depois que o acesso venceu renova a sessão e salva", async ({ page }) => {
  const erros: string[] = [];
  page.on("pageerror", (e) => erros.push(e.message));
  const marca = Date.now().toString().slice(-6);

  await entrar(page);
  await page.goto("/central/clientes?novo=1");
  await page.getByLabel("Nome / razão social").fill(`Loja Sessao ${marca}`);
  await page.getByLabel("CNPJ ou CPF").fill("28.877.451/0001-20");
  await vencerOAcesso(page);
  await page.getByRole("button", { name: "Cadastrar cliente" }).click();

  await expect(page.getByRole("heading", { name: `Loja Sessao ${marca}` })).toBeVisible();
  expect(erros).toEqual([]);
  // O par novo foi gravado: a navegacao seguinte nao passa pela renovacao.
  expect((await page.context().cookies()).some((c) => c.name === "nx_at")).toBe(true);

  // A navegacao com o acesso vencido nao e conferida aqui de proposito: ela
  // passa pelo portao, e o Next reescreve 127.0.0.1 como localhost em toda URL
  // do middleware - o navegador, que esta em 127.0.0.1, iria para outro host,
  // sem os cookies. A janela do notebook abre em localhost e o celular entra
  // pelo nome do Tailscale; os dois casos estao em src/lib/gate.test.ts.
});
