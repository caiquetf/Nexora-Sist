#!/usr/bin/env node
/**
 * Copia os estaticos para dentro do build standalone do Next.
 *
 * O `next build` em modo standalone gera um servidor auto-contido, mas NAO
 * copia `.next/static` para dentro dele - e documentado, e e uma pegadinha de
 * primeira grandeza: o servidor sobe, responde 200, entrega o HTML e nao
 * entrega o JavaScript. A pagina aparece inteira e nao reage a clique nenhum.
 *
 * Aconteceu durante a escrita dos testes de ponta a ponta: a suite inteira
 * falhava em "o botao nao respondeu", com o servidor sadio e o HTML correto.
 * Por isso este passo virou parte do comando que sobe o servidor, em vez de
 * uma linha na documentacao que alguem esquece.
 *
 * O mesmo vale para a imagem Docker da interface, que ja faz esta copia no
 * proprio Dockerfile.
 */
import { cpSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const origem = fileURLToPath(new URL("../apps/web/.next/static", import.meta.url));
const destino = fileURLToPath(
  new URL("../apps/web/.next/standalone/apps/web/.next/static", import.meta.url),
);

if (!existsSync(origem)) {
  console.error(
    "[e2e] `.next/static` nao existe. Rode `pnpm build` antes: os testes de ponta a " +
      "ponta rodam contra o artefato de producao, e nao contra o servidor de desenvolvimento.",
  );
  process.exit(1);
}

cpSync(origem, destino, { recursive: true });
console.log("[e2e] estaticos copiados para o standalone");
