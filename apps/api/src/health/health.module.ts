import { Module } from "@nestjs/common";
import { Pool } from "pg";
import { loadEnv } from "../config/env";
import { HealthController } from "./health.controller";
import { HealthService } from "./health.service";

const APP_VERSION = "0.1.0";

@Module({
  controllers: [HealthController],
  providers: [
    {
      provide: Pool,
      useFactory: () => new Pool({ connectionString: loadEnv().DATABASE_URL, max: 4 }),
    },
    {
      provide: HealthService,
      inject: [Pool],
      useFactory: (pool: Pool) => new HealthService(pool, APP_VERSION),
    },
  ],
})
export class HealthModule {}
