import { Module } from "@nestjs/common";
import { CentralController } from "./api/central.controller.js";
import { CadastrosService } from "./application/cadastros.service.js";
import { CobrancasService } from "./application/cobrancas.service.js";
import { LicencasService } from "./application/licencas.service.js";

/**
 * Ponto de entrada da Central de Licencas para o NestJS.
 *
 * As portas - chaves publicas e modulos vendaveis - vem da aplicacao. Sem os
 * providers delas registrados, a injecao falha na PARTIDA, e nao na primeira
 * licenca emitida.
 */
@Module({
  controllers: [CentralController],
  providers: [CadastrosService, LicencasService, CobrancasService],
  exports: [CadastrosService, LicencasService, CobrancasService],
})
export class CentralModule {}
