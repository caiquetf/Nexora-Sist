import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import { CHAVE_DE_TESTE_ID, PEM_PUBLICO_DE_TESTE } from "./chave-de-teste";

/**
 * Testes de ponta a ponta.
 *
 * Sobem a API e o Next DE VERDADE, contra um PostgreSQL de verdade. Nao ha
 * mock: o que estes testes provam - que o token nunca chega ao JavaScript, que
 * a rota protegida redireciona, que a matriz de permissoes muda o menu -
 * depende do comportamento real dos tres, e um duble de qualquer um deles
 * provaria apenas que o duble concorda comigo.
 *
 * Banco PROPRIO, separado do usado pelos testes de integracao: os dois truncam
 * tabelas, e compartilhar faria uma suite apagar o cenario da outra - o que
 * aparece como teste instavel, nunca como erro claro.
 *
 * `reuseExistingServer: false` sempre, inclusive fora do CI. Reaproveitar um
 * servidor que ja estivesse na porta parece economia de alguns segundos e custa
 * muito mais: a suite passa a testar a build ANTERIOR, verde, enquanto a
 * mudanca recem-compilada nunca chega ao navegador. Aconteceu durante a escrita
 * destes testes, e a unica pista era um teste que continuava passando depois de
 * uma sabotagem deliberada. Porta ocupada agora falha na cara.
 */

export const PORTA_API = Number(process.env.NEXORA_E2E_API_PORT ?? 3101);
export const PORTA_WEB = Number(process.env.NEXORA_E2E_WEB_PORT ?? 3100);
export const BASE = `http://127.0.0.1:${PORTA_WEB}`;
export const API = `http://127.0.0.1:${PORTA_API}/api/v1`;

const BANCO_APP =
  process.env.NEXORA_E2E_APP_DATABASE_URL ??
  "postgresql://nexora_app:nexora@127.0.0.1:5432/nexora_e2e";
export const BANCO_DONO =
  process.env.NEXORA_E2E_ADMIN_DATABASE_URL ??
  "postgresql://nexora:nexora@127.0.0.1:5432/nexora_e2e";

/**
 * Chromium fora do lugar padrao.
 *
 * O ambiente remoto traz o navegador pre-instalado numa revisao que pode nao
 * ser a que esta versao do Playwright baixaria. Quando a variavel existe, usa o
 * que esta la; sem ela - o caso do CI, que roda `playwright install` - usa o
 * padrao.
 */
const navegador = process.env.NEXORA_E2E_CHROMIUM;
const comNavegador = navegador ? { launchOptions: { executablePath: navegador } } : {};

export default defineConfig({
  testDir: ".",
  // Um de cada vez: os testes compartilham UMA instalacao, e paralelismo faria
  // um teste alterar a permissao que o outro esta conferindo.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  timeout: 30_000,
  expect: { timeout: 10_000 },

  use: { baseURL: BASE, trace: "retain-on-failure", ...comNavegador },

  projects: [
    { name: "preparar", testMatch: /preparar\.setup\.ts/ },
    {
      name: "computador",
      dependencies: ["preparar"],
      use: { ...devices["Desktop Chrome"], ...comNavegador },
      testMatch: /(entrada|acesso|cadastros|vendas|financeiro|pdv|central|sessao|nota)\.spec\.ts/,
    },
    {
      /**
       * O criterio de saida da fase: 360px sem rolagem horizontal. E a largura
       * de um Android de entrada - o aparelho do balcao, e nao o telefone de
       * quem escreve o codigo.
       */
      name: "celular",
      dependencies: ["preparar"],
      use: { ...devices["Desktop Chrome"], ...comNavegador, viewport: { width: 360, height: 740 } },
      testMatch: /celular\.spec\.ts/,
    },
  ],

  webServer: [
    {
      // A migration roda antes da API porque a API RECUSA a partida contra
      // banco desatualizado, de proposito. Papeis diferentes na mesma linha: o
      // dono aplica DDL, a aplicacao conecta pelo papel restrito - que e
      // NOSUPERUSER NOBYPASSRLS, senao o E2E nao provaria isolamento nenhum.
      command: "node ../apps/api/dist/migrate.js && node ../apps/api/dist/main.js",
      url: `http://127.0.0.1:${PORTA_API}/api/v1/health`,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
      env: {
        NODE_ENV: "development",
        API_PORT: String(PORTA_API),
        LOG_LEVEL: "error",
        DATABASE_URL: BANCO_APP,
        MIGRATION_DATABASE_URL: BANCO_DONO,
        // O runner procura as migrations a partir do diretorio de trabalho, que
        // aqui e `e2e/`. Explicito para nao depender de onde o Playwright foi
        // chamado.
        MIGRATIONS_DIR: fileURLToPath(new URL("../database/migrations", import.meta.url)),
        // Idem para os modulos: a resolucao por diretorio de trabalho nao
        // alcanca `modules/` a partir daqui, e a falha seria MUDA - sem pasta,
        // sem migration pendente, sem tabela, e o erro so na primeira consulta.
        MODULES_DIR: fileURLToPath(new URL("../modules", import.meta.url)),
        // Todas as requisicoes do E2E saem do mesmo IP; com o limitador ligado,
        // a suite se auto-bloquearia por forca bruta na terceira tela.
        RATE_LIMIT_ENABLED: "false",
        // A chave publica de TESTE, para a Central conferir o que o navegador
        // assinou com a privada de teste. Fora de producao apenas.
        LICENSE_PUBLIC_KEYS: JSON.stringify({ [CHAVE_DE_TESTE_ID]: PEM_PUBLICO_DE_TESTE }),
      },
    },
    {
      // A copia dos estaticos faz parte do comando, e nao da documentacao: sem
      // ela o servidor sobe, responde 200, entrega o HTML e nao entrega o
      // JavaScript - a tela aparece inteira e nao reage a clique nenhum.
      command:
        "node preparar-estaticos.mjs && node ../apps/web/.next/standalone/apps/web/server.js",
      url: BASE,
      reuseExistingServer: false,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
      env: {
        PORT: String(PORTA_WEB),
        HOSTNAME: "127.0.0.1",
        API_INTERNAL_URL: `http://127.0.0.1:${PORTA_API}`,
      },
    },
  ],
});
