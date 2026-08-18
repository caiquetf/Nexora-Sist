import { Controller, Get } from "@nestjs/common";
import { Public } from "../auth/public.decorator";
import type { HealthResponse } from "@nexora/contracts";
import { HealthService } from "./health.service";

@Controller("health")
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /**
   * Verificacao de saude. Publica de proposito: e consumida pelo Docker e pelo
   * Nginx antes de existir sessao. Por isso nao revela nada alem do estado das
   * dependencias - sem versao de biblioteca, sem string de conexao, sem
   * detalhe de erro (SECURITY.md 4).
   */
  @Get()
  @Public()
  async check(): Promise<HealthResponse> {
    return this.health.check();
  }
}
