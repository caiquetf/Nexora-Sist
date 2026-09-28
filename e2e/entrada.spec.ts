import { expect, test } from "@playwright/test";
import { ACESSO, entrar } from "./apoio";
import { PROPRIETARIO } from "./dados";

/**
 * Entrada, saida e o portao das telas protegidas.
 *
 * E aqui que a decisao central da arquitetura de sessao se prova ou cai: o
 * navegador NUNCA tem o token. Um teste de unidade pode afirmar isso sobre o
 * codigo que ele conhece; so o navegador de verdade responde se sobrou alguma
 * credencial em algum canto dele.
 */

test("a tela protegida manda entrar, e volta para onde a pessoa ia", async ({ page }) => {
  await page.goto("/usuarios?search=ana");

  await expect(page).toHaveURL(/\/entrar\?next=/);
  // Perder o destino aqui faz a pessoa entrar e cair na raiz, sem entender por
  // que o link que ela recebeu nao abriu.
  expect(new URL(page.url()).searchParams.get("next")).toBe("/usuarios?search=ana");
});

test("nenhuma credencial fica ao alcance do JavaScript", async ({ page }) => {
  await entrar(page);

  const vestigios = await page.evaluate(() => ({
    cookie: document.cookie,
    local: JSON.stringify(window.localStorage),
    sessao: JSON.stringify(window.sessionStorage),
  }));

  // O cookie e `httpOnly`: existe na requisicao e nao existe para o script. Um
  // XSS nesta pagina nao encontra credencial nenhuma para roubar, porque nao
  // ha nenhuma aqui.
  expect(vestigios.cookie).not.toContain("nx_at");
  expect(vestigios.cookie).not.toContain("nx_rt");
  expect(vestigios.local).toBe("{}");
  expect(vestigios.sessao).toBe("{}");
});

test("senha errada nao diz se o e-mail existe", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(PROPRIETARIO.email);
  await page.getByLabel("Senha").fill("senha-que-nao-e-a-certa");
  await page.getByRole("button", { name: "Entrar" }).click();

  const aviso = page.getByRole("alert");
  await expect(aviso).toBeVisible();
  // Confirmar a existencia da conta entregaria a base de usuarios a quem
  // quisesse enumera-la, e nao ajuda em nada quem esqueceu a senha.
  await expect(aviso).not.toContainText(PROPRIETARIO.email);
  await expect(page).toHaveURL(/\/entrar/);
});

test("sair encerra a sessao de verdade, e nao so no navegador", async ({ page }) => {
  await entrar(page);
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/entrar/);

  // Voltar pelo historico nao pode reabrir a tela: o cookie foi apagado e o
  // nonce girou do lado do servidor.
  await page.goto("/usuarios");
  await expect(page).toHaveURL(/\/entrar/);
});

test("a sessao sobrevive ao recarregar", async ({ page }) => {
  await entrar(page);
  await page.goto("/usuarios");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Usuários" })).toBeVisible();
});

test("a tela de instalacao nao existe mais depois de instalada", async ({ page }) => {
  await page.goto("/instalacao");
  // Deixa-la acessivel so convidaria alguem a tentar criar um segundo
  // proprietario.
  await expect(page).toHaveURL(/\/entrar/);
});

test("o cookie de sessao carrega as protecoes que deve", async ({ page, context }) => {
  await entrar(page);
  const cookies = await context.cookies();
  const acesso = cookies.find((c) => c.name === ACESSO);

  expect(acesso, "o cookie de acesso precisa existir").toBeTruthy();
  expect(acesso!.httpOnly).toBe(true);
  // `lax` e nao `none`: o cookie nao viaja em requisicao de outro site.
  expect(acesso!.sameSite).toBe("Lax");
});

test("a política de conteúdo está no ar, e script sem nonce não roda", async ({ page }) => {
  // O SECURITY.md prometia CSP sem `unsafe-inline` e a interface nao mandava
  // politica nenhuma. Aqui o navegador de verdade confere as duas metades: a
  // tela funciona COM a politica - os scripts do Next levam o nonce -, e um
  // script injetado, sem nonce, e recusado.
  const recusas: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) recusas.push(m.text());
  });

  const resposta = await page.goto("/entrar");
  const politica = resposta?.headers()["content-security-policy"] ?? "";
  expect(politica).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(politica).not.toMatch(/script-src[^;]*unsafe-inline/);

  // A tela reage: se a politica bloqueasse o proprio Next, a pagina apareceria
  // inteira e nao responderia a clique nenhum.
  await entrar(page);
  expect(recusas).toEqual([]);

  // O XSS classico: HTML que entra na pagina com um handler inline. Sem nonce,
  // a politica o recusa - e o navegador registra a recusa.
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      '<img src="/nao-existe.png" onerror="window.__injetado = true">',
    );
  });
  await expect.poll(() => recusas.length).toBeGreaterThan(0);
  expect(
    await page.evaluate(() => (window as { __injetado?: boolean }).__injetado),
  ).toBeUndefined();
});
