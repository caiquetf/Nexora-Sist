import { Global, Module } from "@nestjs/common";
import { loadEnv } from "../config/env";
import { LicenseController } from "./license.controller";
import { HeartbeatService } from "./heartbeat.service";
import { LicenseService } from "./license.service";
import { LICENSE_ENV } from "./license.tokens";

/**
 * Licenciamento.
 *
 * Global porque o AuthGuard e o LicenseStateGuard, ambos globais, dependem dele -
 * e porque a licenca vale para a instalacao inteira, nao por modulo.
 */
@Global()
@Module({
  providers: [
    {
      provide: LICENSE_ENV,
      useFactory: () => {
        const env = loadEnv();
        return {
          NODE_ENV: env.NODE_ENV,
          LICENSE_FILE_PATH: env.LICENSE_FILE_PATH,
          LICENSING_SERVER_URL: env.LICENSING_SERVER_URL,
          LICENSE_HEARTBEAT_MINUTES: env.LICENSE_HEARTBEAT_MINUTES,
          LICENSE_PUBLIC_KEYS: env.LICENSE_PUBLIC_KEYS,
        };
      },
    },
    LicenseService,
    HeartbeatService,
  ],
  controllers: [LicenseController],
  // LICENSE_ENV sai junto: a Central de Licencas monta o anel de chaves pela
  // MESMA configuracao que confere a licenca do proprio sistema.
  exports: [LicenseService, HeartbeatService, LICENSE_ENV],
})
export class LicensingModule {}
