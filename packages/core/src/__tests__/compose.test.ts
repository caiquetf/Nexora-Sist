import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Os caminhos do compose de producao.
 *
 * Caminho relativo em `volumes:` resolve a partir do ARQUIVO do compose, e nao
 * do diretorio de onde se chama o `docker compose`. Errar isso nao produz erro:
 * o Docker cria um diretorio vazio no lugar do arquivo que faltou, e o servico
 * sobe sem configuracao. Foi assim que a API ficou apontando para
 * `infrastructure/docker/secrets` - inexistente - e passaria a gerar um par de
 * chaves efemero a cada reinicio, derrubando toda sessao aberta, sem uma linha
 * de erro.
 *
 * Um teste, e nao uma revisao atenta: o arquivo ja tinha um caminho certo e
 * dois errados ao mesmo tempo.
 */

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const COMPOSE = join(raiz, "infrastructure/docker/compose.prod.yml");

describe("compose de producao", () => {
  /** `secrets/` nasce na instalacao; o resto e versionado e tem de existir. */
  const GERADOS_NA_INSTALACAO = ["secrets", "nginx/certs"];

  it("nenhum caminho montado escapa para dentro de infrastructure/docker", async () => {
    const conteudo = await readFile(COMPOSE, "utf8");
    const diretorioDoCompose = dirname(COMPOSE);

    const montagens = [...conteudo.matchAll(/^\s+- (\.[^:]+):/gm)].map((m) => m[1]!);
    expect(montagens.length, "o compose deveria montar caminhos do host").toBeGreaterThan(0);

    // `./algo` a partir daqui significa `infrastructure/docker/algo` - quase
    // sempre um engano, e um engano que o Docker resolve criando um diretorio
    // vazio em vez de reclamar.
    const dentroDoDocker = montagens.filter((caminho) =>
      resolve(diretorioDoCompose, caminho).startsWith(join(raiz, "infrastructure/docker/")),
    );
    expect(
      dentroDoDocker,
      `apontam para dentro de infrastructure/docker: ${dentroDoDocker.join(", ")}`,
    ).toEqual([]);
  });

  it("todo caminho versionado que o compose monta existe de verdade", async () => {
    const conteudo = await readFile(COMPOSE, "utf8");
    const diretorioDoCompose = dirname(COMPOSE);

    const montagens = [...conteudo.matchAll(/^\s+- (\.[^:]+):/gm)]
      .map((m) => resolve(diretorioDoCompose, m[1]!))
      .filter((caminho) => !GERADOS_NA_INSTALACAO.some((g) => caminho.endsWith(g)));

    const ausentes = montagens.filter((caminho) => !existsSync(caminho));
    expect(ausentes, `caminhos que nao existem: ${ausentes.join(", ")}`).toEqual([]);
  });

  it("o diretorio de segredos e o mesmo que o instalador escreve", async () => {
    const conteudo = await readFile(COMPOSE, "utf8");
    const montagem = /^\s+- (\S+):\/secrets:ro/m.exec(conteudo);
    expect(montagem, "a API precisa montar /secrets").not.toBeNull();

    const instalador = await readFile(join(raiz, "infrastructure/install.sh"), "utf8");
    expect(instalador).toContain('SEGREDOS="${DIRETORIO}/secrets"');
    // O instalador gera as chaves na RAIZ; o compose precisa ler dali. Um
    // desencontro aqui entrega uma instalacao que sobe e nao autentica.
    expect(resolve(dirname(COMPOSE), montagem![1]!)).toBe(join(raiz, "secrets"));
  });
});
