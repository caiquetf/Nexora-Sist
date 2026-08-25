import { expect, test, type Page } from "@playwright/test";
import { entrar } from "./apoio";

/**
 * O Financeiro pela tela: plano de contas, titulo, baixa, balancete.
 *
 * Existe alem dos testes de componente e do E2E de API pelo motivo de sempre: o
 * formulario de baixa manda oito campos, varios deles opcionais, e nada abaixo
 * do navegador prova que o formulario real os monta como a API espera. O
 * defeito equivalente ja aconteceu duas vezes neste projeto - o assistente de
 * importacao na Fase 5, e as listas paralelas na Fase 7.
 *
 * E prova a regra central da fase de ponta a ponta: emitir titulo lanca no
 * razao, baixar lanca de novo, e o balancete fecha nos dois momentos.
 */

/** O plano minimo: caixa, clientes, receita. Criado pela TELA. */
async function montarPlano(page: Page): Promise<void> {
  await page.goto("/financeiro/contas");
  const criar = page.locator("form").filter({ hasText: "Criar conta" });

  for (const [codigo, nome, natureza] of [
    ["1.01", "Caixa", "Ativo"],
    ["1.02", "Clientes", "Ativo"],
    ["3.01", "Receita de servicos", "Receita"],
  ] as const) {
    if (await page.getByRole("row").filter({ hasText: nome }).count()) continue;
    await criar.getByLabel("Código").fill(codigo);
    await criar.getByLabel("Nome").fill(nome);
    await criar.getByLabel("Natureza").selectOption({ label: natureza });
    await criar.getByRole("button", { name: "Criar conta" }).click();
    await expect(page.getByRole("row").filter({ hasText: nome })).toBeVisible();
  }
}

/** Um cliente, criado pela tela de Cadastros. */
async function criarCliente(page: Page, nome: string): Promise<void> {
  await page.goto("/parceiros/novo");
  await page.getByLabel("Tipo de pessoa").selectOption("foreign");
  await page.getByLabel("Razão social").fill(nome);
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("heading", { name: nome })).toBeVisible();
}

async function balanceteFecha(page: Page): Promise<void> {
  await page.goto("/financeiro/balancete");
  await expect(page.getByRole("status")).toContainText("O balancete fecha");
}

test("do plano de contas ao balancete: emitir, baixar parcial e quitar", async ({ page }) => {
  const marca = Date.now().toString().slice(-6);
  const cliente = `Padaria Aurora ${marca}`;

  await entrar(page);
  await montarPlano(page);
  await criarCliente(page, cliente);

  // EMITIR. O titulo nasce com o lancamento: nao existe um sem o outro.
  await page.goto("/financeiro/titulos/novo");
  await page.getByLabel(/^Quem deve/).selectOption({ label: cliente });
  await page.getByLabel(/^Valor/).fill("1000.00");
  await page.getByLabel(/^Conta de clientes/).selectOption({ label: "1.02 — Clientes" });
  await page.getByLabel(/^Conta de receita/).selectOption({ label: "3.01 — Receita de servicos" });
  await page.getByRole("button", { name: "Emitir título" }).click();

  await expect(page.getByRole("heading", { name: /^Título REC/ })).toBeVisible();
  await expect(page.getByText("Em aberto").first()).toBeVisible();
  await balanceteFecha(page);

  // BAIXA PARCIAL. O valor vem preenchido com o que falta; troco por 400.
  await page.goBack();
  const baixa = page.locator("form").filter({ hasText: "Registrar baixa" });
  await expect(baixa.getByLabel(/^Valor/)).toHaveValue("1000.000000");
  await baixa.getByLabel(/^Valor/).fill("400.00");
  await baixa.getByLabel(/^Ou conta contábil/).selectOption({ label: "1.01 — Caixa" });
  await baixa.getByRole("button", { name: "Registrar baixa" }).click();

  await expect(page.getByText(/Baixa registrada/)).toBeVisible();
  await expect(page.getByText("Parcial").first()).toBeVisible();
  await balanceteFecha(page);

  // QUITAR. Agora o valor sugerido e o que sobrou.
  await page.goBack();
  const segunda = page.locator("form").filter({ hasText: "Registrar baixa" });
  await expect(segunda.getByLabel(/^Valor/)).toHaveValue("600.000000");
  await segunda.getByLabel(/^Ou conta contábil/).selectOption({ label: "1.01 — Caixa" });
  await segunda.getByRole("button", { name: "Registrar baixa" }).click();

  await expect(page.getByText("Quitado").first()).toBeVisible();
  // O titulo sumiu do que esta em aberto, e o razao continua fechando.
  await balanceteFecha(page);
  await page.goto("/financeiro/titulos?status=open");
  await expect(page.getByRole("table").getByText(cliente)).toHaveCount(0);
});

test("o estorno devolve o titulo ao aberto, e a baixa fica no historico", async ({ page }) => {
  const marca = Date.now().toString().slice(-6);
  const cliente = `Mercado Sul ${marca}`;

  await entrar(page);
  await montarPlano(page);
  await criarCliente(page, cliente);

  await page.goto("/financeiro/titulos/novo");
  await page.getByLabel(/^Quem deve/).selectOption({ label: cliente });
  await page.getByLabel(/^Valor/).fill("250.00");
  await page.getByLabel(/^Conta de clientes/).selectOption({ label: "1.02 — Clientes" });
  await page.getByLabel(/^Conta de receita/).selectOption({ label: "3.01 — Receita de servicos" });
  await page.getByRole("button", { name: "Emitir título" }).click();
  await expect(page.getByRole("heading", { name: /^Título REC/ })).toBeVisible();

  const baixa = page.locator("form").filter({ hasText: "Registrar baixa" });
  await baixa.getByLabel(/^Ou conta contábil/).selectOption({ label: "1.01 — Caixa" });
  await baixa.getByRole("button", { name: "Registrar baixa" }).click();
  await expect(page.getByText("Quitado").first()).toBeVisible();

  // ESTORNAR: o titulo volta a estar em aberto, e a baixa NAO some.
  const estorno = page.locator("form").filter({ hasText: "Estornar" });
  await estorno.getByLabel(/^Motivo/).fill("cheque devolvido");
  await estorno.getByRole("button", { name: "Estornar" }).click();

  await expect(page.getByText(/continua no histórico/)).toBeVisible();
  await expect(page.getByText("Em aberto").first()).toBeVisible();
  // As DUAS linhas no historico: o fato e a correcao.
  const historico = page.getByRole("table").filter({ hasText: "Principal" });
  await expect(historico.getByText("Baixa", { exact: true })).toBeVisible();
  await expect(historico.getByText("Estorno", { exact: true })).toBeVisible();
  await balanceteFecha(page);
});
