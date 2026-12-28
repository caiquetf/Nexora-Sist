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
  { nome: "modulos", caminho: "/modulos", precisaDeSessao: true },
  // As telas que a Fase 5 acrescentou. O balcao e o deposito sao justamente
  // onde o aparelho e um Android de 360px.
  { nome: "parceiros", caminho: "/parceiros", precisaDeSessao: true },
  { nome: "novo parceiro", caminho: "/parceiros/novo", precisaDeSessao: true },
  { nome: "produtos", caminho: "/produtos", precisaDeSessao: true },
  { nome: "novo produto", caminho: "/produtos/novo", precisaDeSessao: true },
  { nome: "categorias", caminho: "/categorias", precisaDeSessao: true },
  { nome: "importar produtos", caminho: "/produtos/importar", precisaDeSessao: true },
  // Fase 6. O deposito e o balcao sao onde o aparelho e um Android de 360px -
  // e onde a contagem de inventario acontece de pe, com o telefone na mao.
  { nome: "estoque", caminho: "/estoque", precisaDeSessao: true },
  { nome: "depositos", caminho: "/estoque/depositos", precisaDeSessao: true },
  { nome: "inventario", caminho: "/estoque/contagem", precisaDeSessao: true },
  // Artigos religiosos: a quebra e registrada na hora, com a peca lascada na
  // mao e o telefone na outra; a caracteristica e consultada no balcao.
  { nome: "quebras", caminho: "/estoque/quebras", precisaDeSessao: true },
  { nome: "caracteristicas", caminho: "/atributos", precisaDeSessao: true },
  // O preco da paroquia e consultado no balcao, com o cliente na frente.
  { nome: "tabelas de preco", caminho: "/tabelas-de-preco", precisaDeSessao: true },
  // Fase 7. Vender e o que mais acontece longe de uma mesa: o orcamento sai no
  // balcao, com o cliente esperando de pe do outro lado.
  { nome: "vendas", caminho: "/vendas", precisaDeSessao: true },
  { nome: "novo orcamento", caminho: "/vendas/nova", precisaDeSessao: true },
  // Encomenda: o cliente liga perguntando se a imagem chegou, e a resposta sai
  // do telefone no balcao.
  { nome: "encomendas", caminho: "/vendas/encomendas", precisaDeSessao: true },
  { nome: "descontos", caminho: "/configuracoes/descontos", precisaDeSessao: true },
  // Fase 8. Conferir o que vence hoje e uma tarefa de comeco de expediente, e
  // ela acontece no telefone tanto quanto na mesa.
  { nome: "titulos", caminho: "/financeiro/titulos", precisaDeSessao: true },
  { nome: "novo titulo", caminho: "/financeiro/titulos/novo", precisaDeSessao: true },
  { nome: "plano de contas", caminho: "/financeiro/contas", precisaDeSessao: true },
  { nome: "balancete", caminho: "/financeiro/balancete", precisaDeSessao: true },
  { nome: "fluxo de caixa", caminho: "/financeiro/caixa", precisaDeSessao: true },
  // Fase 9. Quem confere a remessa faz isso na doca, com a nota numa mao e o
  // telefone na outra - e nao sentado.
  { nome: "compras", caminho: "/compras", precisaDeSessao: true },
  { nome: "nova compra", caminho: "/compras/nova", precisaDeSessao: true },
  { nome: "entrada por nota", caminho: "/compras/entrada", precisaDeSessao: true },
  { nome: "etiquetas", caminho: "/produtos/etiquetas", precisaDeSessao: true },
  { nome: "recebimentos pendentes", caminho: "/compras/recebimentos", precisaDeSessao: true },
  // Fase 10. O PDV e o caso EXTREMO deste criterio: o aparelho do balcao e um
  // Android de 360px, e a tela precisa caber com o cliente esperando.
  { nome: "frente de caixa", caminho: "/pdv", precisaDeSessao: true },
  { nome: "caixas", caminho: "/pdv/caixas", precisaDeSessao: true },
  { nome: "terminais do pdv", caminho: "/pdv/terminais", precisaDeSessao: true },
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

  // Cada secao fica fechada ate alguem tocar nela, e abre uma por vez.
  const menu = page.getByRole("navigation", { name: "Navegação principal" });
  await expect(menu.getByRole("link", { name: "Usuários" })).toHaveCount(0);
  const configuracoes = menu.getByRole("button", { name: "Configurações" });
  await configuracoes.click();
  await expect(configuracoes).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("link", { name: "Usuários" })).toBeVisible();
  if (process.env.NEXORA_E2E_FOTO) {
    await page.screenshot({ path: `${process.env.NEXORA_E2E_FOTO}/menu-celular.png` });
  }
  // Com a gaveta ABERTA tambem nao pode rolar de lado - e o momento em que
  // mais elementos disputam a largura.
  expect(await rolaDeLado(page), `transbordou em ${await culpadoDoTransbordo(page)}`).toBe(false);

  await menu.getByRole("link", { name: "Usuários" }).click();
  await expect(page).toHaveURL(/\/usuarios/);
});

test("a listagem vira cartao, e nao tabela rolando de lado", async ({ page }) => {
  await entrar(page);
  await page.goto("/usuarios");

  // UMA arvore de DOM, reflowada por CSS - e nao duas, uma escondida na largura
  // da outra. A tabela continua sendo tabela para o leitor de tela (o papel e
  // explicito de proposito: trocar o `display` descarta a semantica implicita),
  // e o que aparece na tela e um cartao por registro.
  const tabela = page.getByRole("table");
  await expect(tabela).toBeVisible();

  // O cabecalho de coluna e o que nao cabe em 360px: some, e quem nomeia o
  // valor passa a ser o rotulo que viaja DENTRO da celula.
  await expect(tabela.getByRole("columnheader").first()).toBeHidden();
  const primeiraLinha = tabela.getByRole("row").first();
  await expect(primeiraLinha.getByText("E-mail", { exact: true })).toBeVisible();

  expect(await rolaDeLado(page), `transbordou em ${await culpadoDoTransbordo(page)}`).toBe(false);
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
  const botao = await page.getByRole("button", { name: "Criar usuário" }).boundingBox();
  expect(botao!.height).toBeGreaterThanOrEqual(44);
});
