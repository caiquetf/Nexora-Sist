import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import helmet from "helmet";
import {
  assertRlsEnforceable,
  createDatabase,
  createPool,
  pendingFromSources,
  resolveModules,
} from "@nexora/core";
import { AppModule } from "./app.module";
import { HttpExceptionFilter } from "./common/http-exception.filter";
import { loadEnv } from "./config/env";
import { migrationSources } from "./config/paths";
import { ENGINE_VERSION, INSTALLED_MODULES } from "./modules/installed";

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

  // Antes de aceitar trafego: o papel do banco esta sujeito a Row Level
  // Security? Superusuario ignora TODA policy silenciosamente, e uma
  // instalacao apontada para o superusuario perderia a segunda barreira do
  // isolamento multiempresa sem nenhum sinal. Em producao isso derruba a
  // partida; em desenvolvimento avisa e segue.
  const bootLogger = new Logger("Bootstrap");
  const pool = createPool(env.DATABASE_URL, 1);
  try {
    const db = createDatabase(pool);

    await assertRlsEnforceable(db, {
      production: env.NODE_ENV === "production",
      warn: (message) => bootLogger.warn(message),
    });

    // Banco desatualizado derruba a partida. A alternativa - subir e responder
    // com tabela faltando ou coluna antiga - transforma um erro de implantacao
    // visivel num defeito intermitente no cliente.
    const { order } = resolveModules({
      manifests: INSTALLED_MODULES,
      engineVersion: ENGINE_VERSION,
    });
    const pending = await pendingFromSources(db, migrationSources(order.map((m) => m.id)));
    if (pending.length > 0) {
      throw new Error(
        `Banco desatualizado: ${pending.length} migration(s) pendente(s):\n` +
          pending.map((m) => `  - ${m}`).join("\n") +
          "\nAplique com `node dist/migrate.js` (servico `migrate` no compose).",
      );
    }
  } finally {
    await pool.end();
  }

  // OpenAPI SEMPRE ativo (ARCHITECTURE.md 6.1). A API e produto: integradores
  // de PDV, e-commerce e marketplace precisam da referencia, e uma referencia
  // gerada do codigo nao diverge dele. Nao ha segredo no formato de uma API
  // cujas rotas exigem autenticacao.
  const openapi = new DocumentBuilder()
    .setTitle("NEXORA ERP")
    .setDescription(
      "API REST do NEXORA. Toda rota exige autenticacao, salvo as marcadas como publicas.",
    )
    .setVersion("1")
    .addBearerAuth()
    .build();
  SwaggerModule.setup("api/docs", app, () => SwaggerModule.createDocument(app, openapi), {
    jsonDocumentUrl: "api/docs.json",
  });

  // Escuta em todas as interfaces DENTRO do container. A API nunca publica
  // porta no host: so o Nginx e exposto (ARCHITECTURE.md 3.1, SECURITY.md 5).
  await app.listen(env.API_PORT, "0.0.0.0");
  bootLogger.log(`API NEXORA na porta ${env.API_PORT} (${env.NODE_ENV})`);
}

void bootstrap();
