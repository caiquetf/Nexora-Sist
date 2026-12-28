import { expect, test, type Page } from "@playwright/test";
import { entrar, garantirDeposito, garantirUnidade } from "./apoio";

/**
 * Entrada por nota, com o XML da NF-e subindo pela tela.
 *
 * O que so o navegador de verdade prova: o arquivo lido pelo `DOMParser` do
 * navegador (e nao pelo do jsdom dos testes de tela), o fornecedor achado pelo
 * CNPJ, o item reconhecido pelo codigo de barras, o pendente ligado a mao - e,
 * na segunda nota do mesmo fornecedor, o codigo dele ja reconhecido.
 */

const CNPJ = "11222333000181";

function nfe(numero: string, chave: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe>
<infNFe Id="NFe${chave}" versao="4.00">
  <ide><serie>1</serie><nNF>${numero}</nNF><dhEmi>2026-12-22T10:31:00-03:00</dhEmi></ide>
  <emit><CNPJ>${CNPJ}</CNPJ><xNome>ERVAS PEDRO COMERCIO LTDA</xNome><xFant>ERVAS PEDRO</xFant></emit>
  <det nItem="1"><prod><cProd>ALE-01</cProd><cEAN>7891234567895</cEAN><xProd>ERVA ALECRIM 30G</xProd>
    <uCom>UN</uCom><qCom>10.0000</qCom><vUnCom>3.00</vUnCom><vProd>30.00</vProd></prod></det>
  <det nItem="2"><prod><cProd>VEL-7</cProd><cEAN>SEM GTIN</cEAN><xProd>VELA 7 DIAS BRANCA</xProd>
    <uCom>UN</uCom><qCom>2.0000</qCom><vUnCom>12.50</vUnCom><vProd>25.00</vProd></prod></det>
  <total><ICMSTot><vProd>55.00</vProd><vFrete>5.00</vFrete><vDesc>0.00</vDesc><vNF>60.00</vNF></ICMSTot></total>
</infNFe></NFe></nfeProc>`;
}

async function produto(page: Page, nome: string, extra: { barcode?: string; venda: string }) {
  await page.goto("/produtos/novo");
  await page.getByLabel("Nome").first().fill(nome);
  if (extra.barcode) await page.locator('input[name="barcode"]').fill(extra.barcode);
  await page.getByLabel("Preço de venda").fill(extra.venda);
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();
}

async function subirXml(page: Page, xml: string) {
  await page.getByLabel("Arquivo XML da nota").setInputFiles({
    name: "nota.xml",
    mimeType: "text/xml",
    buffer: Buffer.from(xml),
  });
}

test("XML da nota: reconhece, liga o pendente, dá entrada e atualiza o preço", async ({ page }) => {
  await entrar(page);
  await garantirUnidade(page);
  await garantirDeposito(page);

  await page.goto("/parceiros/novo");
  await page.getByLabel("Fornecedor").check();
  await page.getByLabel("Cliente").uncheck();
  await page.getByLabel("Tipo de pessoa").selectOption("company");
  await page.getByLabel("Razão social").fill("Ervas Pedro Comercio Ltda");
  await page.getByLabel("CNPJ").fill(CNPJ);
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("heading", { name: "Ervas Pedro Comercio Ltda" })).toBeVisible();

  await produto(page, "Erva Alecrim", { barcode: "7891234567895", venda: "6.00" });
  // Nome unico: outro teste da suite cria uma vela parecida, e a busca por
  // nome acharia as duas - a tela mostra a lista, e o teste escolheria errado.
  const vela = `Vela Branca Nota ${Date.now().toString().slice(-6)}`;
  await produto(page, vela, { venda: "25.00" });

  await page.goto("/compras/entrada");
  await subirXml(page, nfe("4521", "35261211222333000181550010000045211000045210"));
  await expect(page.getByText(/2 itens, 1 reconhecidos, 1 para ligar/)).toBeVisible();
  await expect(page.getByLabel("Fornecedor")).not.toHaveValue("");
  await expect(page.getByRole("row", { name: "Erva Alecrim" })).toBeVisible();

  const busca = page.getByLabel("Produto da loja para VELA 7 DIAS BRANCA");
  await busca.fill(vela);
  await busca.press("Enter");
  const linhaDaVela = page.getByRole("row", { name: vela });
  await expect(linhaDaVela).toBeVisible();

  // O markup muda a venda da vela: custo 12,50, markup 100% = 25,00.
  await linhaDaVela.getByLabel(/Markup/).fill("100");
  await expect(linhaDaVela.getByLabel(/Preço de venda/)).toHaveValue("25.00");
  await page
    .getByRole("row", { name: "Erva Alecrim" })
    .getByLabel(/Preço de venda/)
    .fill("7.50");

  await expect(page.getByLabel("Totais da nota")).toContainText("60,00");
  await page.getByRole("button", { name: "Confirmar entrada" }).click();
  await expect(page.getByText("Entrada lançada.")).toBeVisible();

  // O preco de compra e o da nota; a venda, a que ficou na tela.
  await page.goto("/produtos?search=alecrim");
  await page.getByRole("link", { name: "Erva Alecrim" }).click();
  await expect(page.getByLabel("Preço de compra")).toHaveValue(/^3(\.0+)?$/);
  await expect(page.getByLabel("Preço de venda")).toHaveValue(/^7\.50*$/);

  // A segunda nota do mesmo fornecedor: o codigo VEL-7 ja esta ligado.
  await page.goto("/compras/entrada");
  await subirXml(page, nfe("4600", "35261211222333000181550010000046001000046000"));
  await expect(page.getByText(/2 itens, 2 reconhecidos\./)).toBeVisible();

  // E a primeira de novo e recusada: a mesma chave, entrada dobrada nao.
  await page.goto("/compras/entrada");
  await subirXml(page, nfe("4521", "35261211222333000181550010000045211000045210"));
  // Confirmar so depois do reconhecimento: antes dele o botao ainda espera os
  // itens, e o clique nao manda nada.
  await expect(page.getByText(/Nota 4521 lida: 2 itens, 2 reconhecidos\./)).toBeVisible();
  await page.getByRole("button", { name: "Confirmar entrada" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "já foi lançada" })).toBeVisible();
});
