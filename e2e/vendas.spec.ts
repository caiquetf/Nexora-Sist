import { expect, test, type Page } from "@playwright/test";
import { entrar, garantirDeposito, garantirUnidade } from "./apoio";

/**
 * A venda pela tela, do orcamento ate a mercadoria saindo do deposito.
 *
 * Existe alem dos testes de componente e do E2E de API por um motivo concreto:
 * os itens do orcamento viajam como LISTAS PARALELAS num `<form>` -
 * `items.productCode` repetido N vezes -, e nada abaixo do navegador prova que
 * o formulario real monta essas listas na mesma ordem. O defeito equivalente ja
 * aconteceu no assistente de importacao: teste de acao verde, tela mandando
 * campo vazio.
 *
 * O caminho tambem e a prova de que os TRES modulos conversam so por portas:
 * o cliente vem de Cadastros, o preco do produto vem de Cadastros, e concluir a
 * venda baixa o saldo em Estoque - sem que Vendas importe nenhum dos dois.
 */

/** Um cliente, criado pela tela de Cadastros. Estrangeiro para nao inventar CPF. */
async function criarCliente(page: Page, nome: string): Promise<void> {
  await page.goto("/parceiros/novo");
  await page.getByLabel("Tipo de pessoa").selectOption("foreign");
  await page.getByLabel("Razão social").fill(nome);
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("heading", { name: nome })).toBeVisible();
}

/** Um produto com preco de tabela, e saldo suficiente no deposito. */
async function criarProdutoComSaldo(page: Page, sku: string, nome: string): Promise<void> {
  await page.goto("/produtos/novo");
  await page.getByLabel("Código (SKU)").fill(sku);
  await page.getByLabel("Nome").first().fill(nome);
  await page.getByLabel("Preço de venda").fill("10.00");
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();

  await page.goto("/estoque");
  const lancamento = page.locator("form").filter({ hasText: "Lançar movimento" });
  await lancamento.getByLabel(/^Produto/).fill(sku);
  await lancamento.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await lancamento.getByLabel(/^Quantidade/).fill("50");
  await lancamento.getByRole("button", { name: "Lançar" }).click();
  await expect(page.getByRole("status")).toContainText("Saldo agora");
}

/** O saldo do produto no deposito, lido da lista de Estoque. */
async function saldoNaLista(page: Page, sku: string): Promise<string> {
  await page.goto("/estoque");
  const filtro = page.locator("form").filter({ hasText: "Ver" }).first();
  await filtro.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await filtro.getByRole("button", { name: "Ver" }).click();
  const linha = page.getByRole("table").getByRole("row").filter({ hasText: sku });
  await expect(linha).toBeVisible();
  return (await linha.textContent()) ?? "";
}

test("vender pela tela: orcamento, pedido, venda concluida e o estoque baixado", async ({
  page,
}) => {
  const marca = Date.now().toString().slice(-6);
  const sku = `VND${marca}`;
  const cliente = `Mercado do Ze ${marca}`;

  await entrar(page);
  await garantirUnidade(page);
  await garantirDeposito(page);
  await criarCliente(page, cliente);
  await criarProdutoComSaldo(page, sku, `Arroz Tipo 1 5kg ${marca}`);

  // O ORCAMENTO. Nao promete nada: nem reserva, nem baixa.
  await page.goto("/vendas/nova");
  await page.getByLabel(/^Cliente/).selectOption({ label: cliente });
  await page.getByLabel(/^Depósito/).selectOption({ index: 1 });
  const item = page.getByRole("group").filter({ hasText: "Item 1" });
  // O produto e DIGITADO - bipado, no balcao -, e nao escolhido numa lista: o
  // catalogo tem 200 mil, e os 200 primeiros escondem o resto.
  await item.getByLabel(/^Produto/).fill(sku);
  await item.getByLabel(/^Quantidade/).fill("3");
  await page.getByRole("button", { name: "Criar orçamento" }).click();

  // Criar leva para a ficha, ja com o numero do orcamento e o preco de tabela
  // congelado no documento.
  await expect(page.getByText("Orçamento", { exact: true }).first()).toBeVisible();
  const itens = page.getByRole("table").filter({ hasText: "Produto" }).first();
  await expect(itens.getByRole("row").filter({ hasText: sku })).toBeVisible();
  await expect(page.getByText("R$ 30,00").first()).toBeVisible();

  // O estoque NAO se moveu: orcamento nao e compromisso.
  expect(await saldoNaLista(page, sku)).toContain("50");

  // CONFIRMAR: vira pedido. Reserva a mercadoria, e ainda nao a tira do deposito.
  await page.goBack();
  await page.goBack();
  await expect(page.getByRole("button", { name: "Confirmar pedido" })).toBeVisible();
  await page.getByRole("button", { name: "Confirmar pedido" }).click();
  await expect(page.getByRole("status")).toContainText(/pedido|confirmad/i);
  expect(await saldoNaLista(page, sku)).toContain("50");

  // CONCLUIR: aqui, e so aqui, a mercadoria sai.
  await page.goBack();
  await page.goBack();
  await page.getByRole("button", { name: "Concluir venda" }).click();
  await expect(page.getByRole("status")).toContainText(/estoque/i);

  // 50 - 3 = 47, na lista do deposito - e nao apenas na mensagem da tela.
  expect(await saldoNaLista(page, sku)).toContain("47");

  // E a venda aparece na lista, filtrada por situacao.
  await page.goto("/vendas?status=fulfilled");
  await expect(page.getByRole("table").getByText(cliente)).toBeVisible();
});

test("a trilha do documento diz quem mudou o que, e o motivo do cancelamento", async ({ page }) => {
  const marca = Date.now().toString().slice(-6);
  const sku = `CAN${marca}`;
  const cliente = `Padaria Aurora ${marca}`;

  await entrar(page);
  await garantirUnidade(page);
  await garantirDeposito(page);
  await criarCliente(page, cliente);
  await criarProdutoComSaldo(page, sku, `Farinha de Trigo 1kg ${marca}`);

  await page.goto("/vendas/nova");
  await page.getByLabel(/^Cliente/).selectOption({ label: cliente });
  await page.getByLabel(/^Depósito/).selectOption({ index: 1 });
  const item = page.getByRole("group").filter({ hasText: "Item 1" });
  await item.getByLabel(/^Produto/).fill(sku);
  await item.getByLabel(/^Quantidade/).fill("2");
  await page.getByRole("button", { name: "Criar orçamento" }).click();
  await expect(page.getByRole("heading", { name: "O que fazer agora" })).toBeVisible();

  // Cancelar PEDE o motivo: meses depois, "por que este pedido foi cancelado" e
  // a pergunta que aparece, e sem o campo a resposta nao existe em lugar nenhum.
  const cancelamento = page.locator("form").filter({ hasText: "Cancelar" });
  await cancelamento.getByLabel(/^Motivo/).fill("Cliente desistiu na hora");
  await cancelamento.getByRole("button", { name: "Cancelar" }).click();

  await expect(page.getByText("Cancelado").first()).toBeVisible();
  // A trilha guarda o motivo, e nao so o estado.
  const historico = page.getByRole("table").filter({ hasText: "Passou a ser" });
  await expect(historico.getByText("Cliente desistiu na hora")).toBeVisible();

  // Estado final: a ficha nao oferece mais nada a fazer.
  await expect(page.getByRole("heading", { name: "O que fazer agora" })).toBeHidden();
});
