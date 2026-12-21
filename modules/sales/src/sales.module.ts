import { Module } from "@nestjs/common";
import { DescontosController } from "./api/descontos.controller.js";
import { FidelidadeController } from "./api/fidelidade.controller.js";
import { VendasController } from "./api/vendas.controller.js";
import { DescontosService } from "./application/descontos.service.js";
import { FidelidadeService } from "./application/fidelidade.service.js";
import { VendasService } from "./application/vendas.service.js";

/**
 * Ponto de entrada do modulo Vendas para o NestJS.
 *
 * O modulo traz o proprio controller e servico. O que ele NAO traz e a
 * implementacao das portas - catalogo e estoque: quem as fornece e a aplicacao,
 * que conhece os tres modulos. Sem esses providers registrados, a injecao falha
 * na PARTIDA, e nao na primeira requisicao.
 */
@Module({
  controllers: [VendasController, DescontosController, FidelidadeController],
  providers: [VendasService, DescontosService, FidelidadeService],
  exports: [VendasService, DescontosService, FidelidadeService],
})
export class SalesModule {}
