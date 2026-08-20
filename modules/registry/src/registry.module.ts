import { Module } from "@nestjs/common";
import { PartnersController } from "./api/partners.controller.js";
import { PartnersService } from "./application/partners.service.js";

/**
 * Ponto de entrada do modulo Cadastros para o NestJS.
 *
 * As rotas sao registradas na PARTIDA, uma vez, como todas as outras. A
 * ativacao por empresa nao registra nem remove rota: uma requisicao pode chegar
 * para a empresa A com o modulo ligado e para a B com ele desligado no mesmo
 * segundo, entao as rotas precisam existir de qualquer forma. O que muda e a
 * resposta do guard (MODULE_SYSTEM.md 5).
 */
@Module({
  controllers: [PartnersController],
  providers: [PartnersService],
  exports: [PartnersService],
})
export class RegistryModule {}
