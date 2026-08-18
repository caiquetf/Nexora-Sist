import { Injectable, Logger } from "@nestjs/common";
import type { DependencyHealth, HealthResponse } from "@nexora/contracts";
import { Pool } from "pg";

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly pool: Pool,
    private readonly version: string,
  ) {}

  async check(): Promise<HealthResponse> {
    const dependencies = [await this.checkDatabase()];
    const status = dependencies.every((d) => d.status === "up") ? "ok" : "degraded";
    return {
      status,
      version: this.version,
      timestamp: new Date().toISOString(),
      dependencies,
    };
  }

  private async checkDatabase(): Promise<DependencyHealth> {
    const startedAt = performance.now();
    try {
      await this.pool.query("SELECT 1");
      return {
        name: "postgres",
        status: "up",
        latencyMs: Math.round(performance.now() - startedAt),
      };
    } catch (error) {
      // O detalhe fica no log do servidor; a resposta diz apenas "down".
      this.logger.error(
        "Health check do banco falhou",
        error instanceof Error ? error.stack : error,
      );
      return { name: "postgres", status: "down" };
    }
  }
}
