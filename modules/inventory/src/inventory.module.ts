import { Module } from "@nestjs/common";
import { EstoqueController } from "./api/estoque.controller.js";
import { ContagemService } from "./application/contagem.service.js";
import { DepositosService } from "./application/depositos.service.js";
import { MovimentosService } from "./application/movimentos.service.js";
import { QuebrasService } from "./application/quebras.service.js";
import { SaldosService } from "./application/saldos.service.js";

/**
 * Ponto de entrada do modulo Estoque para o NestJS.
 *
 * O modulo traz os proprios controllers e servicos. O que ele NAO traz e a
 * implementacao da porta do catalogo (`CATALOGO_DE_PRODUTOS`): quem a fornece e
 * a aplicacao, que conhece os dois modulos. Sem esse provider registrado, a
 * injecao falha na PARTIDA, e nao na primeira requisicao - que e onde se quer
 * descobrir que faltou ligar uma ponta.
 */
@Module({
  controllers: [EstoqueController],
  providers: [DepositosService, MovimentosService, SaldosService, ContagemService, QuebrasService],
  exports: [DepositosService, MovimentosService, SaldosService, ContagemService, QuebrasService],
})
export class InventoryModule {}
