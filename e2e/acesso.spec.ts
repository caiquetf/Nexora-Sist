import { expect, test } from "@playwright/test";
import { entrar } from "./apoio";
import { PROPRIETARIO } from "./dados";

/**
 * Gestao de acesso, do cadastro ate o efeito.
 *
 * O que so um teste de ponta a ponta prova: que criar um usuario numa tela
 * produz alguem que consegue entrar, que o papel dele limita o que ele ve, e
 * que mexer na matriz de permissoes muda o menu de quem ja esta dentro. Cada
 * pedaco disso ja tem teste de unidade; a corrente inteira, so aqui.
 */

/** E-mail unico por execucao: a suite nao limpa o banco entre casos. */
const novoEmail = () => `operador-${Date.now()}-${Math.floor(Math.random() * 1e4)}@exemplo.com.br`;

async function criarUsuario(
  page: import("@playwright/test").Page,
  dados: { email: string; nome: string; senha: string; papel: string },
): Promise<void> {
  await page.goto("/usuarios/novo");
  await page.getByLabel("Nome", { exact: false }).first().fill(dados.nome);
  await page.getByLabel("E-mail").fill(dados.email);
  await page.getByLabel("Senha").fill(dados.senha);
  await page.getByLabel("Papel").selectOption(dados.papel);
  await page.getByRole("button", { name: "Criar usuário" }).click();
  // Criar leva para a FICHA de quem foi criado, e nao deixa o formulario limpo
  // com uma faixa verde em cima - que le como "nao salvou". Esperar a ficha e
  // esperar a prova de que gravou.
  await expect(page.getByRole("heading", { name: dados.nome, level: 1 })).toBeVisible();
}

test("quem e criado na tela consegue entrar", async ({ page }) => {
  const email = novoEmail();
  const senha = "outra-frase-bem-longa";

  await entrar(page);
  await criarUsuario(page, { email, nome: "Bruno Operador", senha, papel: "operator" });

  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/entrar/);

  await entrar(page, { email, password: senha });
  // A conta criada na tela e uma conta de verdade, com senha de verdade.
  await expect(page).toHaveURL(/\/$/);
});

test("o papel decide o que a pessoa enxerga", async ({ page }) => {
  const email = novoEmail();
  const senha = "mais-uma-frase-bem-longa";

  await entrar(page);
  await criarUsuario(page, { email, nome: "Carla Consulta", senha, papel: "viewer" });
  await page.getByRole("button", { name: "Sair" }).click();
  // Espera a saida terminar: `sair` navega por conta propria, e comecar outra
  // navegacao em cima dela aborta a primeira.
  await expect(page).toHaveURL(/\/entrar/);

  await entrar(page, { email, password: senha });

  // O menu vem do backend, das MESMAS concessoes que os guards usam.
  await expect(page.getByRole("link", { name: "Usuários" })).toHaveCount(0);

  // E o menu nao e a protecao: a rota nega por conta propria.
  await page.goto("/usuarios");
  await expect(page.getByText(/não tem permissão/i)).toBeVisible();
});

test("a matriz de permissoes muda o menu de quem ja esta dentro", async ({ page, browser }) => {
  const email = novoEmail();
  const senha = "frase-longa-para-auditoria";

  await entrar(page);
  await criarUsuario(page, { email, nome: "Diego Gerente", senha, papel: "manager" });

  // Uma segunda sessao, do gerente, aberta ANTES da mudanca. Por padrao o
  // catalogo da auditoria a partir de gerencia.
  const outra = await browser.newContext();
  const doGerente = await outra.newPage();
  await entrar(doGerente, { email, password: senha });
  // O menu esconde os itens ate alguem abrir a secao: abre Configuracoes.
  const menu = doGerente.getByRole("navigation", { name: "Menu" });
  await menu.getByRole("button", { name: "Configurações" }).click();
  await expect(menu.getByRole("link", { name: "Auditoria" })).toBeVisible();

  // O proprietario RESTRINGE a auditoria: tira do papel de gerencia.
  await page.goto("/permissoes");
  const linha = page.getByRole("row").filter({ hasText: "core.audit.view" });
  await linha.getByRole("checkbox", { name: /^Gerência/ }).uncheck();
  await page.getByRole("button", { name: "Salvar matriz" }).click();
  await expect(page.getByRole("status")).toContainText("Matriz salva");

  // Vale na requisicao seguinte, sem novo login: a autorizacao e lida do banco
  // a cada requisicao e nunca sai do token. Se o papel viesse do token, o
  // gerente continuaria vendo a auditoria ate ele expirar.
  await doGerente.reload();
  // Com o menu ABERTO: fechado, nenhum link aparece, e contar zero ali nao
  // provaria nada.
  await menu.getByRole("button", { name: "Configurações" }).click();
  await expect(menu.getByRole("link", { name: "Usuários" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Auditoria" })).toHaveCount(0);
  // E o menu nao e a protecao: a rota nega por conta propria.
  await doGerente.goto("/auditoria");
  await expect(doGerente.getByText(/não tem permissão/i)).toBeVisible();

  // Devolve o padrao: os testes compartilham uma instalacao, e deixar a matriz
  // alterada faria o proximo caso investigar um cenario que ninguem montou.
  await page.goto("/permissoes");
  await page
    .getByRole("row")
    .filter({ hasText: "core.audit.view" })
    .getByRole("checkbox", { name: /^Gerência/ })
    .check();
  await page.getByRole("button", { name: "Salvar matriz" }).click();
  await expect(page.getByRole("status")).toContainText("Matriz salva");

  await outra.close();
});

test("desativar alguem derruba a sessao na hora", async ({ page, browser }) => {
  const email = novoEmail();
  const senha = "frase-longa-para-desativar";

  await entrar(page);
  await criarUsuario(page, { email, nome: "Elisa Operadora", senha, papel: "operator" });

  const outra = await browser.newContext();
  const daElisa = await outra.newPage();
  await entrar(daElisa, { email, password: senha });

  await page.goto("/usuarios");
  await page.getByRole("link", { name: "Editar" }).first().click();
  await page.getByRole("link", { name: "Voltar" }).waitFor();
  await page.goto(`/usuarios?search=${encodeURIComponent(email)}`);
  await page.getByRole("link", { name: "Editar" }).first().click();
  await page.getByLabel("Ativo nesta empresa").uncheck();
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("status")).toContainText("atualizado");

  // Sem esperar o token expirar: o nonce de sessao girou, e todo token ja
  // emitido para a pessoa perdeu a validade.
  await daElisa.goto("/usuarios");
  await expect(daElisa).toHaveURL(/\/entrar/);

  await outra.close();
});

test("a acao aparece na auditoria, com quem a fez", async ({ page }) => {
  const email = novoEmail();

  await entrar(page);
  await criarUsuario(page, {
    email,
    nome: "Fabio Auditado",
    senha: "frase-longa-do-fabio",
    papel: "operator",
  });

  await page.goto("/auditoria?action=core.user.create");
  const tabela = page.getByRole("table");
  await expect(tabela).toContainText("core.user.create");
  // Quem fez, e nao apenas o que foi feito.
  await expect(tabela).toContainText(PROPRIETARIO.name);
});

test("a exportacao da auditoria baixa um CSV de verdade", async ({ page }) => {
  await entrar(page);
  await page.goto("/auditoria");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: /Exportar CSV/ }).click(),
  ]);

  expect(download.suggestedFilename()).toMatch(/^auditoria-\d{4}-\d{2}-\d{2}\.csv$/);
  const fluxo = await download.createReadStream();
  const pedacos: Buffer[] = [];
  for await (const p of fluxo) pedacos.push(p as Buffer);
  const conteudo = Buffer.concat(pedacos).toString("utf8");

  // Cabecalho e pelo menos uma linha: um arquivo so com cabecalho passaria por
  // "exportou" sem ter exportado nada.
  expect(conteudo.split("\n").length).toBeGreaterThan(1);
  expect(conteudo).toContain("core.");
});
