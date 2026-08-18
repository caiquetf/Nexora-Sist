import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { HttpExceptionFilter } from "./common/http-exception.filter";
import { loadEnv } from "./config/env";

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule, {
    logger:
      env.LOG_LEVEL === "debug" ? ["debug", "log", "warn", "error"] : ["log", "warn", "error"],
  });

  // O padrao do helmet para frameguard e SAMEORIGIN; SECURITY.md 4 especifica
  // DENY. Um ERP nunca precisa ser embutido em iframe, nem pela propria
  // origem, e DENY fecha a porta de clickjacking sem excecao a manter.
  app.use(helmet({ frameguard: { action: "deny" } }));
  app.useGlobalFilters(new HttpExceptionFilter());
  // A validacao de entrada e por schema Zod, aplicada por rota com
  // ZodValidationPipe (common/zod-validation.pipe.ts). Nao ha pipe global:
  // o ValidationPipe do Nest depende de class-validator, que este projeto nao
  // usa - o schema vem de @nexora/contracts e e compartilhado com a interface.
  app.setGlobalPrefix("api/v1");
  app.enableShutdownHooks();

  // Escuta em todas as interfaces DENTRO do container. A API nunca publica
  // porta no host: so o Nginx e exposto (ARCHITECTURE.md 3.1, SECURITY.md 5).
  await app.listen(env.API_PORT, "0.0.0.0");
  new Logger("Bootstrap").log(`API NEXORA na porta ${env.API_PORT} (${env.NODE_ENV})`);
}

void bootstrap();
