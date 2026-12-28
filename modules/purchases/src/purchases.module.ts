import { Module } from "@nestjs/common";
import { ComprasController } from "./api/compras.controller.js";
import { ComprasService } from "./application/compras.service.js";
import { EntradaPorNotaService } from "./application/entrada-por-nota.service.js";

/**
 * Ponto de entrada do modulo Compras para o NestJS.
 *
 * O modulo traz o proprio controller e servico. O que ele NAO traz e a
 * implementacao das portas - catalogo, estoque e financeiro: quem as fornece e
 * a aplicacao, que conhece os modulos todos. Sem esses providers registrados, a
 * injecao falha na PARTIDA, e nao na primeira requisicao.
 */
@Module({
  controllers: [ComprasController],
  providers: [ComprasService, EntradaPorNotaService],
  exports: [ComprasService, EntradaPorNotaService],
})
export class PurchasesModule {}
