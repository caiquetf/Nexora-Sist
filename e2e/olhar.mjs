import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const BASE = "http://127.0.0.1:3700";
const PASTA = "/tmp/telas";
const CONTA = { email: "ana@exemplo.com.br", password: "uma-frase-bem-longa-1" };

const TELAS = [
  ["entrada", "/entrar"],
  ["painel", "/"],
  ["usuarios", "/usuarios"],
  ["novo-usuario", "/usuarios/novo"],
  ["empresa", "/empresa"],
  ["permissoes", "/permissoes"],
  ["auditoria", "/auditoria"],
  ["licenca", "/licenca"],
];

const navegador = await chromium.launch({
  executablePath: "/opt/pw-browsers/chromium",
  args: ["--no-sandbox"],
});

const problemas = [];

for (const [rotulo, largura, altura] of [
  ["computador", 1280, 900],
  ["celular", 360, 740],
]) {
  const ctx = await navegador.newContext({ viewport: { width: largura, height: altura } });
  const page = await ctx.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") problemas.push(`[${rotulo}] console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problemas.push(`[${rotulo}] pageerror: ${e.message}`));

  // Entra pela tela, como um cliente faria.
  await page.goto(`${BASE}/entrar`, { waitUntil: "networkidle" });
  await page.screenshot({ path: `${PASTA}/${rotulo}-entrada.png`, fullPage: true });

  await page.getByLabel("E-mail").fill(CONTA.email);
  await page.getByLabel("Senha").fill(CONTA.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/entrar"), { timeout: 15000 });

  for (const [nome, caminho] of TELAS.slice(1)) {
    await page.goto(`${BASE}${caminho}`, { waitUntil: "networkidle" });
    await page.screenshot({ path: `${PASTA}/${rotulo}-${nome}.png`, fullPage: true });
    const rola = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    if (rola) problemas.push(`[${rotulo}] ${caminho} rola de lado`);
  }

  // No celular, a gaveta aberta.
  if (rotulo === "celular") {
    await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
    const botao = page.getByRole("button", { name: /menu|navega/i }).first();
    if (await botao.count()) {
      await botao.click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${PASTA}/celular-gaveta.png`, fullPage: true });
    }
  }

  // Tema escuro, na tela mais densa.
  await ctx.close();
}

const escuro = await navegador.newContext({
  viewport: { width: 1280, height: 900 },
  colorScheme: "dark",
});
const p2 = await escuro.newPage();
await p2.goto(`${BASE}/entrar`, { waitUntil: "networkidle" });
await p2.getByLabel("E-mail").fill(CONTA.email);
await p2.getByLabel("Senha").fill(CONTA.password);
await p2.getByRole("button", { name: "Entrar" }).click();
await p2.waitForURL((u) => !u.pathname.startsWith("/entrar"), { timeout: 15000 });
for (const nome of ["usuarios", "permissoes", "licenca"]) {
  await p2.goto(`${BASE}/${nome}`, { waitUntil: "networkidle" });
  await p2.screenshot({ path: `${PASTA}/escuro-${nome}.png`, fullPage: true });
}
await escuro.close();

await navegador.close();
console.log(
  problemas.length === 0 ? "nenhum problema de console ou rolagem" : problemas.join("\n"),
);
