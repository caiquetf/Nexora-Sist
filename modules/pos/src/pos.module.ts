import { Module } from "@nestjs/common";
import { CaixaController } from "./api/caixa.controller.js";
import { CaixaService } from "./application/caixa.service.js";
import { EsperaService } from "./application/espera.service.js";
import { ContaService } from "./application/conta.service.js";
import { PreferenciasDoBalcaoService } from "./application/preferencias.service.js";

/**
 * Ponto de entrada do modulo PDV para o NestJS.
 *
 * O modulo traz o proprio controller e servico. O que ele NAO traz e a
 * implementacao das portas - catalogo, vendas e financeiro: quem as fornece e a
 * aplicacao, que conhece os modulos todos. Sem esses providers registrados, a
 * injecao falha na PARTIDA, e nao na primeira requisicao.
 */
@Module({
  controllers: [CaixaController],
  providers: [CaixaService, PreferenciasDoBalcaoService, EsperaService, ContaService],
  exports: [CaixaService, PreferenciasDoBalcaoService],
})
export class PosModule {}
