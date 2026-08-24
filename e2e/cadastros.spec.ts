import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { entrar } from "./apoio";

/**
 * O modulo Cadastros pela tela.
 *
 * A importacao esta aqui, e nao apenas no teste da acao, por um motivo que
 * custou um defeito: o arquivo e lido no NAVEGADOR e viaja num campo oculto.
 * O teste da Server Action manda o texto pronto, e o da API tambem - os dois
 * passavam verdes enquanto a tela mandava o campo VAZIO, porque o React
 * reescrevia o valor do campo nao controlado. Quem escolhia um arquivo lia
 * "Escolha um arquivo CSV." logo depois de te-lo escolhido.
 *
 * Nenhuma camada abaixo do navegador consegue provar esta parte.
 */

/** Um arquivo como o que sai do sistema antigo: `;`, virgula decimal, e erros. */
function arquivoDoSistemaAntigo(prefixo: string): string {
  const pasta = mkdtempSync(join(tmpdir(), "nexora-import-"));
  const caminho = join(pasta, "catalogo.csv");
  writeFileSync(
    caminho,
    [
      "codigo;descricao;preco;ean",
      `${prefixo}-1;Leite Integral 1L;5,49;7891000100103`,
      `${prefixo}-2;Biscoito Recheado 130g;3,29;`,
      `${prefixo}-3;;9,90;`,
      `${prefixo}-4;Amaciante 2L;15,90;9999999999999`,
      `${prefixo}-1;Leite Integral 1L (repetido);5,49;`,
    ].join("\n"),
    "utf8",
  );
  return caminho;
}

/**
 * Produto exige unidade, e a instalacao nasce sem nenhuma.
 *
 * Criada pela TELA, e nao pela API: e o primeiro passo real de quem acabou de
 * instalar, e se ele estiver quebrado nada mais do modulo funciona.
 */
async function garantirUnidade(page: import("@playwright/test").Page): Promise<void> {
  await page.goto("/categorias");
  if (await page.getByText("UN — Unidade", { exact: false }).count()) return;
  await page.getByLabel("Sigla").fill("UN");
  await page.getByLabel("Nome", { exact: false }).first().fill("Unidade");
  await page.getByRole("button", { name: "Criar unidade" }).click();
  await expect(page.getByText("UN — Unidade", { exact: false })).toBeVisible();
}

test("importar um catalogo pela tela, do arquivo ate a lista", async ({ page }) => {
  const prefixo = `IMP${Date.now().toString().slice(-6)}`;
  await entrar(page);
  await garantirUnidade(page);
  await page.goto("/produtos/importar");

  await page.setInputFiles('input[type="file"]', arquivoDoSistemaAntigo(prefixo));
  await page.getByRole("button", { name: "Ler arquivo" }).click();

  // O mapeamento foi ADIVINHADO pelos nomes das colunas do arquivo antigo:
  // mapear onze colunas a mao antes de ver qualquer resultado e onde a
  // importacao e abandonada.
  await expect(page.getByLabel("Código (obrigatório)")).toHaveValue("codigo");
  await expect(page.getByLabel("Nome (obrigatório)")).toHaveValue("descricao");
  await expect(page.getByLabel("Preço de venda")).toHaveValue("preco");

  // O ensaio percorre o arquivo inteiro e nao grava nada.
  await page.getByRole("button", { name: "Ensaiar" }).click();
  await expect(page.getByRole("status")).toContainText("Nada foi gravado");

  // As linhas boas entram; as ruins voltam com linha, campo e motivo - e o
  // arquivo inteiro NAO e recusado por causa delas.
  const relatorio = page.locator("section").filter({ hasText: "Ensaiar e gravar" });
  await expect(relatorio.getByText("2 a criar")).toBeVisible();
  await expect(relatorio.getByText("3 recusada(s)")).toBeVisible();
  await expect(relatorio.getByRole("row").filter({ hasText: "nome vazio" })).toBeVisible();
  await expect(relatorio.getByRole("row").filter({ hasText: /repetido/ })).toBeVisible();

  await page.getByRole("button", { name: "Gravar de verdade" }).click();
  await expect(page.getByRole("status")).toContainText("2 criado");

  // E o que foi importado esta no catalogo, encontravel pela busca.
  await page.goto("/produtos?q=leite");
  await expect(page.getByText("Leite Integral 1L")).toBeVisible();
  await expect(page.getByText(`${prefixo}-1`)).toBeVisible();
});

test("cadastrar um produto pela tela, e acha-lo pela busca", async ({ page }) => {
  const sku = `MAN${Date.now().toString().slice(-6)}`;
  await entrar(page);
  await garantirUnidade(page);
  await page.goto("/produtos/novo");

  await page.getByLabel("Código (SKU)").fill(sku);
  await page.getByLabel("Nome").first().fill("Manteiga com Sal 200g");
  await page.getByLabel("Preço de venda").fill("12.90");
  await page.getByRole("button", { name: "Cadastrar" }).click();

  // Criar leva para a ficha: formulario limpo com faixa verde le como "nao
  // salvou".
  await expect(page.getByRole("heading", { name: "Manteiga com Sal 200g" })).toBeVisible();

  // A busca acha sem acento e por palavra do MEIO do nome - ninguem digita o
  // nome inteiro, e ninguem digita acento.
  await page.goto("/produtos?q=manteiga");
  await expect(page.getByText(sku)).toBeVisible();
});

test("lancar entrada e ver o saldo, pela tela", async ({ page }) => {
  // O caminho inteiro do Estoque: criar deposito, lancar entrada, e o saldo
  // aparecendo na lista. So aqui a ponte entre Estoque e Cadastros - a unidade
  // que decide se meia peca entra - e exercitada pelo navegador.
  const sku = `EST${Date.now().toString().slice(-6)}`;
  await entrar(page);
  await garantirUnidade(page);

  await page.goto("/produtos/novo");
  await page.getByLabel("Código (SKU)").fill(sku);
  await page.getByLabel("Nome").first().fill("Sabão em Pó 1,6kg");
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("heading", { name: "Sabão em Pó 1,6kg" })).toBeVisible();

  // Um deposito, se ainda nao houver.
  await page.goto("/estoque/depositos");
  if (!(await page.getByText("CD — Central").count())) {
    await page.getByLabel(/^Filial/).selectOption({ index: 1 });
    await page.getByLabel(/^Código/).fill("CD");
    await page.getByLabel(/^Nome/).fill("Central");
    await page.getByRole("button", { name: "Criar depósito" }).click();
    await expect(page.getByRole("status")).toContainText("Depósito criado");
  }

  await page.goto("/estoque");
  // A tela tem DOIS seletores de deposito - o filtro e o do lancamento -, e
  // essa ambiguidade e real: o teste precisa dizer de qual esta falando, como
  // uma pessoa diria.
  const lancamento = page.locator("form").filter({ hasText: "Lançar movimento" });
  // O produto e digitado, e nao escolhido numa lista: a tela precisa alcancar
  // um catalogo de 200 mil, e no deposito o caminho natural e bipar o codigo.
  await lancamento.getByLabel(/^Produto/).fill(sku);
  await lancamento.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await lancamento.getByLabel(/^Quantidade/).fill("12");
  await lancamento.getByRole("button", { name: "Lançar" }).click();
  await expect(page.getByRole("status")).toContainText("Saldo agora");

  // E o saldo esta na lista do deposito - nao apenas na mensagem.
  const filtro = page.locator("form").filter({ hasText: "Ver" }).first();
  await filtro.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await filtro.getByRole("button", { name: "Ver" }).click();
  // Dentro da TABELA: o nome tambem aparece na lista do seletor de produto do
  // formulario, e a pergunta aqui e sobre o saldo.
  const tabela = page.getByRole("table");
  await expect(tabela.getByRole("link", { name: "Sabão em Pó 1,6kg" })).toBeVisible();
  await expect(tabela.getByText(sku)).toBeVisible();
  await expect(tabela.getByText("12", { exact: true })).toBeVisible();
});
