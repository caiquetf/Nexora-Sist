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
const NGINX = join(raiz, "infrastructure/nginx");
const INSTALADOR = join(raiz, "infrastructure/install.sh");

/**
 * O compose como o Docker o le SEM `.env`.
 *
 * `${VAR:-padrao}` vira `padrao`: e o valor que uma instalacao recebe quando
 * ninguem definiu a variavel, e e justamente esse caminho que precisa apontar
 * para um arquivo que existe.
 */
async function composeComPadroes(): Promise<string> {
  return (await readFile(COMPOSE, "utf8")).replace(/\$\{[A-Z_]+:-([^}]*)\}/g, "$1");
}

describe("compose de producao", () => {
  /** `secrets/` nasce na instalacao; o resto e versionado e tem de existir. */
  const GERADOS_NA_INSTALACAO = ["secrets", "nginx/certs"];

  it("nenhum caminho montado escapa para dentro de infrastructure/docker", async () => {
    const conteudo = await composeComPadroes();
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
    const conteudo = await composeComPadroes();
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

/**
 * TLS na borda.
 *
 * O cookie de sessao so recebe `Secure` quando a requisicao chega por HTTPS -
 * `apps/web/src/lib/session.ts` decide isso pelo `X-Forwarded-Proto` que o
 * nginx define. Servir em http nao gera erro nenhum: a instalacao abre, o login
 * funciona, e a sessao de todo mundo - inclusive a do proprietario, que vale 30
 * dias - trafega em claro na rede da loja, junto com a senha digitada na tela
 * de entrada.
 *
 * O arquivo enviado tinha SO `listen 80`, sem nenhum bloco TLS, enquanto o
 * compose publicava a 443, o instalador conferia a saude em `https://` e o
 * INSTALL.md mandava abrir `https://`. Nada disso reclamava. Por isso a
 * verificacao virou teste.
 */
describe("TLS na borda", () => {
  it("a configuracao padrao do nginx termina TLS", async () => {
    const conf = await readFile(join(NGINX, "nexora.conf"), "utf8");
    expect(conf).toMatch(/listen\s+443\s+ssl/);
    expect(conf).toMatch(/ssl_certificate\s+\/etc\/nginx\/certs\//);
    expect(conf).toMatch(/ssl_certificate_key\s+\/etc\/nginx\/certs\//);
  });

  it("a porta 80 nao serve a aplicacao: ela sobe para HTTPS", async () => {
    const conf = await readFile(join(NGINX, "nexora.conf"), "utf8");
    const porta80 = /server\s*\{[^}]*listen\s+80;[\s\S]*?\n\}/.exec(conf)?.[0] ?? "";
    expect(porta80, "o bloco da porta 80 deveria existir").not.toBe("");
    expect(porta80).toMatch(/return\s+30[12]\s+https:/);
    // Nenhum `proxy_pass` ali dentro: se houver, a aplicacao continua
    // alcancavel em claro mesmo com o TLS configurado ao lado.
    expect(porta80).not.toMatch(/proxy_pass/);
  });

  it("toda configuracao publica o protocolo real para a aplicacao", async () => {
    // Vale tambem para a variante sem TLS: la o valor sera `http`, e o cookie
    // sair sem `Secure` e a consequencia CORRETA. O defeito seria mandar
    // `https` fixo, ou repassar o que o cliente mandou.
    for (const nome of ["nexora.conf", "nexora-sem-tls.conf"]) {
      const conf = await readFile(join(NGINX, nome), "utf8");
      const locations = [...conf.matchAll(/location\s+\S+\s*\{[\s\S]*?\n {4}\}/g)].map((m) => m[0]);
      expect(locations.length, `${nome} deveria ter locations`).toBeGreaterThan(0);
      for (const bloco of locations) {
        expect(bloco, `${nome}: ${bloco.slice(0, 40)}`).toMatch(
          /proxy_set_header\s+X-Forwarded-Proto\s+\$scheme;/,
        );
      }
    }
  });

  it("o instalador gera o certificado no caminho que o nginx le", async () => {
    const conf = await readFile(join(NGINX, "nexora.conf"), "utf8");
    const instalador = await readFile(INSTALADOR, "utf8");

    // `/etc/nginx/certs` do lado do contentor, `infrastructure/nginx/certs` do
    // lado do host - o compose amarra os dois. O que este teste impede e o
    // desencontro dos NOMES: nginx procurando `nexora.crt` e o instalador
    // gerando `fullchain.pem` produz um servico que nem sobe.
    for (const diretiva of ["ssl_certificate", "ssl_certificate_key"]) {
      const caminho = new RegExp(`${diretiva}\\s+/etc/nginx/certs/(\\S+);`).exec(conf)?.[1];
      expect(caminho, `${diretiva} deveria apontar para /etc/nginx/certs`).toBeTruthy();
      expect(instalador, `o instalador nao gera ${caminho ?? "?"}`).toContain(
        `\${CERTS}/${caminho ?? ""}`,
      );
    }
  });

  it("a variante sem TLS existe e e escolhida por decisao explicita", async () => {
    // Ela pode existir - ha instalacao atras de um proxy que ja termina TLS.
    // O que nao pode e ser o PADRAO: o compose sem `.env` tem de montar a
    // configuracao com TLS.
    const conteudo = await composeComPadroes();
    expect(conteudo).toContain("../nginx/nexora.conf:/etc/nginx/conf.d/default.conf:ro");

    const instalador = await readFile(INSTALADOR, "utf8");
    expect(instalador).toContain("--sem-tls");
    expect(instalador).toContain('NGINX_CONF="nexora-sem-tls.conf"');
  });
});
