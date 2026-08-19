import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { AuthController } from "./auth.controller";
import { AuthGuard } from "./auth.guard";
import { AuthService } from "./auth.service";
import { KeysService } from "./keys.service";
import { RATE_LIMIT_CONFIG, RateLimitGuard, type RateLimitConfig } from "./rate-limit.guard";
import { loadEnv } from "../config/env";
import { LicenseStateGuard } from "../licensing/license.guard";

/**
 * Os dois guards sao GLOBAIS e nesta ordem: limite de requisicoes primeiro,
 * autenticacao depois. Uma enxurrada de tokens invalidos e barrada antes de
 * custar uma verificacao de assinatura e uma ida ao banco por requisicao.
 */
@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    KeysService,
    {
      provide: RATE_LIMIT_CONFIG,
      useFactory: (): RateLimitConfig => {
        const env = loadEnv();
        return {
          enabled: env.RATE_LIMIT_ENABLED,
          defaultPerMinute: env.RATE_LIMIT_DEFAULT_PER_MINUTE,
        };
      },
    },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    // DEPOIS do AuthGuard, e a ordem importa: quem nao esta autenticado recebe
    // 401 por isso, e nao uma resposta sobre o estado da licenca desta
    // instalacao - que nao e informacao publica.
    { provide: APP_GUARD, useClass: LicenseStateGuard },
  ],
  exports: [AuthService, KeysService],
})
export class AuthModule {}
