import { Module } from "@nestjs/common";
import { Pool } from "pg";
import { HealthController } from "./health.controller";
import { HealthService } from "./health.service";

const APP_VERSION = "0.1.0";

@Module({
  controllers: [HealthController],
  providers: [
    {
      // O Pool vem do DatabaseModule (global): uma conexao para a aplicacao
      // inteira, em vez de um pool por modulo.
      provide: HealthService,
      inject: [Pool],
      useFactory: (pool: Pool) => new HealthService(pool, APP_VERSION),
    },
  ],
})
export class HealthModule {}
