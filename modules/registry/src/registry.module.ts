import { Module } from "@nestjs/common";
import { EtiquetasController } from "./api/etiquetas.controller.js";
import { PartnersController } from "./api/partners.controller.js";
import { ProductsController } from "./api/products.controller.js";
import { TabelasDePrecoController } from "./api/tabelas-de-preco.controller.js";
import { EtiquetasService } from "./application/etiquetas.service.js";
import { AttributesService } from "./application/attributes.service.js";
import { CatalogService } from "./application/catalog.service.js";
import { ImportService } from "./application/import.service.js";
import { PacotesService } from "./application/pacotes.service.js";
import { PartnersService } from "./application/partners.service.js";
import { ProductsService } from "./application/products.service.js";
import { TabelasDePrecoService } from "./application/tabelas-de-preco.service.js";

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
  controllers: [
    PartnersController,
    ProductsController,
    TabelasDePrecoController,
    EtiquetasController,
  ],
  providers: [
    PartnersService,
    ProductsService,
    CatalogService,
    ImportService,
    AttributesService,
    PacotesService,
    TabelasDePrecoService,
    EtiquetasService,
  ],
  exports: [
    PartnersService,
    ProductsService,
    CatalogService,
    ImportService,
    AttributesService,
    PacotesService,
    TabelasDePrecoService,
    EtiquetasService,
  ],
})
export class RegistryModule {}
