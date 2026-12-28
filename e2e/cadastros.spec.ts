import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { entrar, garantirDeposito, garantirUnidade } from "./apoio";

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

  // Salvar volta para a lista, com o produto salvo ja selecionado.
  await expect(page).toHaveURL(/\/produtos\?salvo=/);
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();
  await expect(page.getByRole("toolbar")).toContainText("Manteiga com Sal 200g");

  // A busca acha sem acento e por palavra do MEIO do nome - ninguem digita o
  // nome inteiro, e ninguem digita acento.
  await page.goto("/produtos?q=manteiga");
  await expect(page.getByText(sku)).toBeVisible();
});

test("produto novo sem código: o sistema numera e gera a etiqueta da loja", async ({ page }) => {
  // A loja nao inventa codigo: deixa em branco, e recebe o padrao que ja usa
  // nas etiquetas do Venda Plus - "1", o numero do produto e o verificador.
  await entrar(page);
  await garantirUnidade(page);
  await page.goto("/produtos/novo");
  await expect(page.getByLabel(/^Unidade/)).toHaveValue(/.+/);
  await expect(page.getByLabel(/^Unidade/).locator("option:checked")).toHaveText(/^UN —/);

  await page.getByLabel("Nome").first().fill("Vela de Sete Dias Branca");
  await page.getByLabel("Preço de venda").fill("9.90");
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();

  await expect(page.getByRole("toolbar")).toContainText("Vela de Sete Dias Branca");
  await page.goto("/produtos?search=vela sete");
  await page
    .getByRole("row")
    .filter({ hasText: "Vela de Sete Dias Branca" })
    .getByRole("link", { name: "Editar" })
    .click();
  await expect(page.getByRole("heading", { name: "Vela de Sete Dias Branca" })).toBeVisible();
  await expect(page.getByLabel("Código (SKU)")).toHaveValue(/^\d{10}$/);
  await expect(page.getByLabel("Código de barras")).toHaveValue(/^1\d{12}$/);
});

test("selecionar um produto na lista e copiá-lo: tudo igual, código novo", async ({ page }) => {
  await entrar(page);
  await garantirUnidade(page);
  await page.goto("/produtos/novo");
  await page.getByLabel("Nome").first().fill("Imagem de São Jorge 20cm");
  await page.getByLabel("Preço de venda").fill("89.90");
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();
  // O codigo do salvo aparece na barra, ao lado do nome.
  const original = await page.getByRole("toolbar").locator(".font-mono").innerText();

  // Clicar na linha (fora do nome e do Editar) so seleciona; o Copiar vale
  // para o selecionado.
  await page.goto("/produtos?search=jorge");
  const linha = page.getByRole("row").filter({ hasText: "Imagem de São Jorge 20cm" });
  await linha.getByText("R$").click();
  await expect(linha).toHaveAttribute("aria-selected", "true");
  await page.getByRole("toolbar").getByRole("link", { name: "Copiar" }).click();

  await expect(page.getByRole("heading", { name: /Cópia de Imagem de São Jorge/ })).toBeVisible();
  await expect(page.getByLabel("Preço de venda")).toHaveValue("89.90");
  await expect(page.getByLabel("Código (SKU)")).toHaveValue("");
  await page.getByLabel("Nome").first().fill("Imagem de São Jorge 30cm");
  await page.getByRole("button", { name: "Cadastrar" }).click();

  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();
  const barra = page.getByRole("toolbar");
  await expect(barra).toContainText("Imagem de São Jorge 30cm");
  await expect(barra.locator(".font-mono")).not.toHaveText(original);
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
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();

  await garantirDeposito(page);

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

test("etiquetas: manda da lista para a fila, junta outro produto e sai numa folha só", async ({
  page,
}) => {
  await entrar(page);
  await garantirUnidade(page);
  // A fila e da empresa e fica guardada: comeca vazia, para a conta valer.
  await page.goto("/produtos/etiquetas");
  for (const tipo of ["Produto", "Roupa"]) {
    const imprimir = page.getByRole("region", { name: "Imprimir" });
    if (!(await imprimir.isVisible())) break;
    await imprimir.getByLabel(new RegExp(`^${tipo} \\(`)).check();
    const tirar = page.getByRole("button", { name: `Tirar da fila as de ${tipo}` });
    if (await tirar.isEnabled()) {
      await tirar.click();
      await page.getByRole("button", { name: "Sim, tirar da fila" }).click();
    }
  }
  await expect(page.getByText(/A fila está vazia/)).toBeVisible();

  const camiseta = `Camiseta Etiqueta ${Date.now().toString().slice(-6)}`;
  await page.goto("/produtos/novo");
  await page.getByLabel("Nome").first().fill(camiseta);
  await page.getByLabel("Preço de venda").fill("60.00");
  // O tipo de etiqueta e da ficha, como no sistema anterior.
  await page.getByLabel("Tipo de etiqueta").selectOption("roupa");
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();

  await page.goto("/produtos/novo");
  await page.getByLabel("Nome").first().fill("Terço Lágrima de Nossa Senhora Grande");
  await page.getByLabel("Nome na etiqueta").fill("TERÇO LAG.NSA SRA");
  await page.getByLabel("Preço de venda").fill("52.50");
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();

  // Da lista: o produto salvo ja vem selecionado; a janela so pede quantas.
  await page.getByRole("toolbar").getByRole("button", { name: "Etiqueta" }).click();
  const janela = page.getByRole("dialog", { name: "Lançar etiquetas" });
  await expect(janela).toContainText("Terço Lágrima de Nossa Senhora Grande");
  // So numero: a letra digitada nao entra.
  await janela.getByLabel("Quantidade").fill("");
  await janela.getByLabel("Quantidade").pressSequentially("7x");
  await expect(janela.getByLabel("Quantidade")).toHaveValue("7");
  await janela.getByRole("button", { name: "Mandar para a fila" }).click();
  await expect(janela.getByRole("status")).toContainText("7 etiquetas de Terço");
  await janela.getByRole("link", { name: "Ir para Etiquetas" }).click();

  // Na tela de etiquetas: a fila guardada, e mais um produto pela busca.
  await expect(page.getByRole("heading", { name: "Etiquetas", level: 1 })).toBeVisible();
  await expect(
    page.getByRole("row", { name: "Terço Lágrima de Nossa Senhora Grande" }),
  ).toBeVisible();
  const incluir = page.getByRole("region", { name: "Incluir na fila" });
  await incluir.getByLabel("Produto", { exact: true }).fill(camiseta);
  await incluir.getByLabel("Quantidade").fill("4");
  await incluir.getByRole("button", { name: "Incluir" }).click();
  // Entrou como roupa sem ninguem escolher: veio da ficha.
  const linhaDaCamiseta = page.getByRole("row", { name: camiseta });
  await expect(linhaDaCamiseta.getByLabel(/^Modelo de/)).toHaveValue("roupa");

  // Primeiro as de produto. Posicao 58 com 7: 3 no fim da folha e 4 na outra.
  const imprimir = page.getByRole("region", { name: "Imprimir" });
  await expect(imprimir.getByLabel("Produto (7)")).toBeChecked();
  await page.getByLabel(/Começar na posição/).fill("58");
  await expect(imprimir).toContainText("7 etiquetas, 2 folhas");
  await imprimir.getByRole("link", { name: "Visualizar e imprimir" }).click();

  await expect(
    page.getByRole("heading", { name: "7 etiquetas de produto, 2 folhas" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Folha 1" }).locator(".etiqueta")).toHaveCount(3);
  await expect(page.getByRole("region", { name: "Folha 2" }).locator(".etiqueta")).toHaveCount(4);
  const primeira = page.locator(".etiqueta").first();
  await expect(primeira).toContainText("TERÇO LAG.NSA SRA");
  await expect(primeira).toContainText("52,50");
  await expect(primeira.getByRole("img", { name: /^Código de barras 1\d{12}$/ })).toBeVisible();
  // Folha de produto: nenhuma camiseta nela.
  await expect(page.locator(".etiqueta").filter({ hasText: camiseta.toUpperCase() })).toHaveCount(
    0,
  );

  if (process.env.NEXORA_E2E_FOTO) {
    await page.screenshot({ path: `${process.env.NEXORA_E2E_FOTO}/etiquetas.png`, fullPage: true });
    await page.emulateMedia({ media: "print" });
    await page.pdf({
      path: `${process.env.NEXORA_E2E_FOTO}/etiquetas.pdf`,
      preferCSSPageSize: true,
    });
    await page.emulateMedia({ media: "screen" });
  }

  // Impressas as de produto, so elas saem da fila; as de roupa esperam.
  await page.getByRole("link", { name: "Voltar à fila" }).click();
  await page.getByRole("button", { name: "Tirar da fila as de Produto" }).click();
  await page.getByRole("button", { name: "Sim, tirar da fila" }).click();
  await expect(
    page.getByRole("row", { name: "Terço Lágrima de Nossa Senhora Grande" }),
  ).toHaveCount(0);
  await expect(page.getByRole("row", { name: camiseta })).toBeVisible();

  // Agora as de roupa: so a camiseta, na folha de roupa.
  await imprimir.getByLabel("Roupa (4)").check();
  await page.getByLabel(/Começar na posição/).fill("1");
  await imprimir.getByRole("link", { name: "Visualizar e imprimir" }).click();
  await expect(page.getByRole("heading", { name: "4 etiquetas de roupa, 1 folha" })).toBeVisible();
  await expect(page.locator(".etiqueta").first()).toContainText(camiseta.toUpperCase());
  await page.getByRole("link", { name: "Voltar à fila" }).click();
  await page.getByLabel("Roupa (4)").check();
  await page.getByRole("button", { name: "Tirar da fila as de Roupa" }).click();
  await page.getByRole("button", { name: "Sim, tirar da fila" }).click();
  await expect(page.getByText(/A fila está vazia/)).toBeVisible();
});
