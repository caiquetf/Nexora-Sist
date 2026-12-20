import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import {
  assertRlsEnforceable,
  createDatabase,
  createPool,
  pendingFromSources,
  resolveModules,
} from "@nexora/core";
import { AppModule } from "./app.module";
import { configureApp } from "./app.setup";
import { loadEnv } from "./config/env";
import { migrationSources } from "./config/paths";
import { ENGINE_VERSION, INSTALLED_MODULES } from "./modules/installed";
import { LicenseService } from "./licensing/license.service";
import { HeartbeatService } from "./licensing/heartbeat.service";

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger:
      env.LOG_LEVEL === "debug" ? ["debug", "log", "warn", "error"] : ["log", "warn", "error"],
  });

  // A MESMA configuracao que o arranjo de teste aplica (app.setup.ts): enquanto
  // cada um montava a sua, a suite exercitava uma aplicacao diferente da que o
  // cliente recebe.
  configureApp(app, env);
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

  // Depois das migrations: a identidade vive numa tabela criada por elas.
  //
  // NAO derruba a partida por licenca ausente ou vencida. E por uma instalacao
  // sem licenca que o administrador entra, exporta os dados e aplica a licenca
  // nova; recusar subir transformaria pendencia comercial em indisponibilidade
  // total, que e exatamente o que o LICENSING.md 2 proibe.
  const licenca = app.get(LicenseService);
  const capacidades = await licenca.initialize();
  bootLogger.log(`Instalação ${licenca.code} - licença: ${capacidades.state}`);
  if (capacidades.warning) bootLogger.warn(capacidades.warning.message);

  // Depois de tudo o mais estar de pe, e sem esperar por ele: uma instalacao
  // sem rede de saida sobe igual, o que e cenario contratado e nao degradacao.
  app.get(HeartbeatService).start();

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

  // No contentor, `0.0.0.0` e a rede interna do compose: a API nunca publica
  // porta no host, so o Nginx e exposto (ARCHITECTURE.md 3.1, SECURITY.md 5).
  // Na instalacao Windows nao ha Nginx, e o instalador grava `API_HOST=
  // 127.0.0.1` para a API nao aparecer na rede da loja (ver config/env.ts).
  await app.listen(env.API_PORT, env.API_HOST);
  bootLogger.log(`API NEXORA em ${env.API_HOST}:${env.API_PORT} (${env.NODE_ENV})`);
}

void bootstrap();
