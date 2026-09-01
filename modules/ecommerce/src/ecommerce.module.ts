import { Module } from "@nestjs/common";
import { EcommerceController } from "./api/ecommerce.controller.js";
import { VitrineController } from "./api/vitrine.controller.js";
import { AnunciosService } from "./application/anuncios.service.js";
import { PedidosService } from "./application/pedidos.service.js";
import { VitrineService } from "./application/vitrine.service.js";

/**
 * O modulo NestJS da Loja.
 *
 * Dois controllers de proposito: `EcommerceController` exige identidade,
 * empresa e permissao; `VitrineController` atende quem nao entrou. As duas
 * bordas tem regras opostas sobre quem chama e sobre o que pode sair na
 * resposta, e junta-las faria a proxima rota herdar a decisao errada por estar
 * no arquivo errado.
 *
 * As portas nao sao providas aqui: a APLICACAO as registra, porque so ela sabe
 * quais modulos existem nesta instalacao (MODULE_SYSTEM.md 6).
 */
@Module({
  controllers: [EcommerceController, VitrineController],
  providers: [VitrineService, PedidosService, AnunciosService],
  exports: [VitrineService, PedidosService, AnunciosService],
})
export class EcommerceModule {}
