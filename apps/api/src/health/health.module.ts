import { Module } from "@nestjs/common";
import { Pool } from "pg";
import { HealthController } from "./health.controller";
import { HealthService } from "./health.service";
import { appVersion } from "../config/paths";

// O Pool vem do DatabaseModule, que e global: uma conexao para a aplicacao
// inteira, em vez de um pool por modulo.
@Module({
  controllers: [HealthController],
  providers: [
    {
      provide: HealthService,
      inject: [Pool],
      useFactory: (pool: Pool) => new HealthService(pool, appVersion()),
    },
  ],
})
export class HealthModule {}
