#!/usr/bin/env node
/**
 * Monta a pasta que o instalador empacota, a partir de um build ja feito.
 *
 *   pnpm build
 *   node desktop/windows/montar-pacote.mjs <saida>
 *
 * O layout espelha as imagens Docker (infrastructure/docker/*.Dockerfile), e
 * pelos mesmos motivos: as migrations do kernel e as de cada modulo viajam ao
 * lado da API, senao uma instalacao nova sobe com o banco vazio, e o erro so
 * aparece na primeira consulta como "relation does not exist".
 *
 * Node, PostgreSQL e WinSW NAO vem daqui: sao baixados pelo workflow, com hash
 * conferido (ver dependencias.json). Este script so lida com o que este
 * repositorio produz.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const saida = resolve(process.argv[2] ?? join(raiz, "desktop/windows/pacote"));

/** Nenhum link pode sobrar: e a garantia de que o pacote nao depende de onde foi montado. */
function conferirSemLinks(pasta) {
  for (const nome of readdirSync(pasta)) {
    const caminho = join(pasta, nome);
    const info = lstatSync(caminho);
    if (info.isSymbolicLink()) throw new Error(`link simbolico no pacote: ${caminho}`);
    if (info.isDirectory()) conferirSemLinks(caminho);
  }
}

function exigir(caminho, dica) {
  if (!existsSync(caminho)) throw new Error(`nao encontrado: ${caminho}\n${dica}`);
}

exigir(join(raiz, "apps/api/dist/main.js"), "rode `pnpm build` antes.");
exigir(
  join(raiz, "apps/web/.next/standalone"),
  "rode `pnpm build` antes (a interface usa output: standalone).",
);

rmSync(saida, { recursive: true, force: true });
mkdirSync(join(saida, "app"), { recursive: true });

// --- API ---------------------------------------------------------------------
const api = join(saida, "app/api");
console.log("[pacote] API (pnpm deploy --prod)");
// `hoisted`: `node_modules` plano, de pastas reais. O padrao do pnpm sao links
// simbolicos para `.pnpm/`, e o instalador do Windows nao cria link: ele os
// segue e copia o conteudo, separando cada pacote das dependencias vizinhas.
execFileSync(
  "pnpm",
  ["--config.node-linker=hoisted", "--filter", "@nexora/api", "--prod", "deploy", "--legacy", api],
  {
    cwd: raiz,
    stdio: "inherit",
    shell: process.platform === "win32",
  },
);
// Os atalhos de `.bin` sao links, e sao para linha de comando, que o servico
// nao usa.
rmSync(join(api, "node_modules/.bin"), { recursive: true, force: true });
cpSync(join(raiz, "database/migrations"), join(api, "database/migrations"), { recursive: true });
for (const modulo of readdirSync(join(raiz, "modules"))) {
  const origem = join(raiz, "modules", modulo, "src/migrations");
  if (existsSync(origem)) {
    cpSync(origem, join(api, "modules", modulo, "migrations"), { recursive: true });
  }
}

// --- Telas -------------------------------------------------------------------
// O `.next/static` precisa entrar no standalone: sem ele o Next entrega o HTML
// e nao entrega o JavaScript, e a tela aparece inteira sem reagir a clique
// nenhum (CLAUDE.md, testes de ponta a ponta).
const telas = join(saida, "app/web");
console.log("[pacote] telas (Next standalone + static + public)");
// O `standalone` gerado sobre o `node_modules` padrao do pnpm e feito de links,
// e o Next depende das pastas VIZINHAS de cada pacote no `.pnpm/`: resolver os
// links copia o pacote sem os vizinhos, e as telas morrem com "Cannot find
// module 'styled-jsx'". Nao ha copia que conserte isso - o build precisa vir
// de um `node_modules` plano. Recusa, e diz como.
try {
  conferirSemLinks(join(raiz, "apps/web/.next/standalone"));
} catch {
  throw new Error(
    "o build das telas tem links simbolicos e nao pode ser empacotado.\n" +
      "Apague os node_modules e instale em modo plano antes do build:\n" +
      "  pnpm install --frozen-lockfile --config.node-linker=hoisted\n" +
      "  pnpm build",
  );
}
cpSync(join(raiz, "apps/web/.next/standalone"), telas, { recursive: true });
cpSync(join(raiz, "apps/web/.next/static"), join(telas, "apps/web/.next/static"), {
  recursive: true,
});
if (existsSync(join(raiz, "apps/web/public"))) {
  cpSync(join(raiz, "apps/web/public"), join(telas, "apps/web/public"), { recursive: true });
}

// --- Runtime -----------------------------------------------------------------
console.log("[pacote] runtime");
mkdirSync(join(saida, "runtime"), { recursive: true });
for (const arquivo of ["comum.mjs", "configurar.mjs", "servico.mjs"]) {
  cpSync(join(raiz, "desktop/windows/runtime", arquivo), join(saida, "runtime", arquivo));
}

conferirSemLinks(saida);
console.log(`[pacote] pronto em ${saida}`);
