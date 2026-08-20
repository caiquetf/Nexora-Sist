import type { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import { HttpExceptionFilter } from "./common/http-exception.filter";
import type { Env } from "./config/env";

/** Prefixo de TODA rota. Versionado desde o inicio: a API e produto. */
export const API_PREFIX = "api/v1";

/**
 * Configuracao de plataforma da aplicacao: cabecalhos, filtro de erro, prefixo e
 * confianca em proxy.
 *
 * Existe como funcao unica porque a partida de producao (`main.ts`) e o arranjo
 * de teste (`__tests__/app.harness.ts`) precisam ser a MESMA aplicacao. Enquanto
 * cada um montava a sua, o que a suite exercitava divergia do que o cliente
 * recebia - o `trust proxy` e os cabecalhos do helmet existiam so em producao,
 * onde nenhum teste os alcancava.
 */
export function configureApp(app: NestExpressApplication, env: Env): void {
  // O padrao do helmet para frameguard e SAMEORIGIN; SECURITY.md 4 especifica
  // DENY. Um ERP nunca precisa ser embutido em iframe, nem pela propria
  // origem, e DENY fecha a porta de clickjacking sem excecao a manter.
  app.use(helmet({ frameguard: { action: "deny" } }));

  // Quem esta do outro lado da conexao? Atras de proxy reverso o socket vem do
  // proxy, e sem `trust proxy` o Express reporta o IP dele em `request.ip`:
  // limitador por IP com um unico balde para a instalacao inteira e auditoria
  // registrando sempre o mesmo endereco. Com um numero de saltos o Express
  // desconta exatamente os proxies declarados de `X-Forwarded-For` e descarta o
  // resto, que e texto escrito pelo cliente. Ver TRUST_PROXY_HOPS em config/env.
  app.set("trust proxy", env.TRUST_PROXY_HOPS);

  /*
   * Tamanho maximo do corpo.
   *
   * Explicito porque o padrao do Express - 100 kB - e invisivel e pequeno
   * demais para um ERP: a importacao de cadastros manda o CSV no corpo, e um
   * arquivo de migracao de sistema legado passa disso na primeira tentativa. O
   * modo de falha e um 413 sem explicacao, depois de a pessoa esperar a subida.
   *
   * O numero e o MESMO do `client_max_body_size` do Nginx de proposito: com o
   * limite da aplicacao abaixo do limite do proxy, o arquivo sobe inteiro pela
   * rede para ser recusado no fim - o pior dos dois mundos.
   */
  app.useBodyParser("json", { limit: env.MAX_BODY_SIZE });
  app.useBodyParser("urlencoded", { limit: env.MAX_BODY_SIZE, extended: true });

  app.useGlobalFilters(new HttpExceptionFilter());
  // A validacao de entrada e por schema Zod, aplicada por rota com
  // ZodValidationPipe (common/zod-validation.pipe.ts). Nao ha pipe global:
  // o ValidationPipe do Nest depende de class-validator, que este projeto nao
  // usa - o schema vem de @nexora/contracts e e compartilhado com a interface.
  app.setGlobalPrefix(API_PREFIX);
}
