import { expect, type Page } from "@playwright/test";
import { PROPRIETARIO } from "./dados";

/** Nomes dos cookies de sessao. Repetidos aqui de proposito: se a interface os
 *  renomear sem querer, o teste que confere as protecoes deve reprovar. */
export const ACESSO = "nx_at";
export const RENOVACAO = "nx_rt";

/** Entra pela TELA, e nao por atalho: e o caminho que o cliente usa. */
export async function entrar(
  page: Page,
  credenciais: { email: string; password: string } = PROPRIETARIO,
): Promise<void> {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(credenciais.email);
  await page.getByLabel("Senha").fill(credenciais.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/$|\/usuarios/);
}

/**
 * A pagina rola de lado?
 *
 * Compara a largura do documento com a da janela. E a definicao literal do
 * criterio de saida da fase, e a unica que nao depende de alguem olhar.
 */
export async function rolaDeLado(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const doc = document.documentElement;
    // Um pixel de folga: arredondamento de subpixel em zoom fracionario aparece
    // como 1px de diferenca sem que nada esteja de fato transbordando.
    return doc.scrollWidth > doc.clientWidth + 1;
  });
}

/**
 * O elemento que empurra a pagina para a direita, para o erro dizer ONDE.
 *
 * So a borda DIREITA importa: em escrita da esquerda para a direita, conteudo
 * que sai pela esquerda nao aumenta o `scrollWidth`. A gaveta de navegacao
 * fechada vive exatamente ali - a -256px -, e apontar para ela mandaria quem
 * for corrigir procurar no lugar errado.
 *
 * Devolve o que vai MAIS longe, e nao o primeiro encontrado: o primeiro
 * costuma ser um contorno que so esta acompanhando o filho que de fato
 * transborda.
 */
export async function culpadoDoTransbordo(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const limite = document.documentElement.clientWidth;
    let pior: { descricao: string; direita: number } | null = null;

    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const caixa = el.getBoundingClientRect();
      if (caixa.width === 0 || caixa.right <= limite + 1) continue;
      if (!pior || caixa.right > pior.direita) {
        const classe = el.className ? `.${String(el.className).trim().split(/\s+/).join(".")}` : "";
        pior = {
          descricao: `${el.tagName.toLowerCase()}${classe} vai ate ${Math.round(caixa.right)}px, a janela tem ${limite}px`,
          direita: caixa.right,
        };
      }
    }
    return pior?.descricao ?? null;
  });
}

/**
 * Produto exige unidade, e a instalacao nasce sem nenhuma.
 *
 * Criada pela TELA, e nao pela API: e o primeiro passo real de quem acabou de
 * instalar, e se ele estiver quebrado nada mais dos modulos de negocio funciona.
 */
export async function garantirUnidade(page: Page): Promise<void> {
  await page.goto("/categorias");
  if (await page.getByText("UN — Unidade", { exact: false }).count()) return;
  await page.getByLabel("Sigla").fill("UN");
  await page.getByLabel("Nome", { exact: false }).first().fill("Unidade");
  await page.getByRole("button", { name: "Criar unidade" }).click();
  await expect(page.getByText("UN — Unidade", { exact: false })).toBeVisible();
}

/** Um deposito, se ainda nao houver. Criado pela tela, como o operador faria. */
export async function garantirDeposito(page: Page): Promise<void> {
  await page.goto("/estoque/depositos");
  // A procura e pela LINHA da tabela, e nao pelo texto "CD — Central": codigo e
  // nome sao celulas separadas, e a busca pela cadeia junta nunca encontrava
  // nada - o ajudante recriava o deposito toda vez e so nao falhava porque um
  // unico teste o chamava com o banco recem-limpo.
  if (await page.getByRole("row").filter({ hasText: "Central" }).count()) return;
  await page.getByLabel(/^Filial/).selectOption({ index: 1 });
  await page.getByLabel(/^Código/).fill("CD");
  await page.getByLabel(/^Nome/).fill("Central");
  await page.getByRole("button", { name: "Criar depósito" }).click();
  await expect(page.getByRole("status")).toContainText("Depósito criado");
}
