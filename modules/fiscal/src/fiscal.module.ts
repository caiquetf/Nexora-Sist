import { Module } from "@nestjs/common";
import { FiscalController } from "./api/fiscal.controller.js";
import { EmissaoService } from "./application/emissao.service.js";
import { RegrasTributariasService } from "./application/regras.service.js";
import { SeriesService } from "./application/series.service.js";

/**
 * Ponto de entrada do modulo Fiscal para o NestJS.
 *
 * O modulo traz controller e servicos. O que ele NAO traz e a implementacao das
 * portas - o emissor (sidecar), Vendas, catalogo e parceiros: quem as fornece e
 * a aplicacao, que e o unico lugar cujo trabalho e saber quais pecas existem
 * nesta instalacao. Sem esses providers registrados, a injecao falha na
 * PARTIDA, e nao na primeira nota que alguem tentar emitir.
 */
@Module({
  controllers: [FiscalController],
  providers: [EmissaoService, RegrasTributariasService, SeriesService],
  exports: [EmissaoService, RegrasTributariasService, SeriesService],
})
export class FiscalModule {}
