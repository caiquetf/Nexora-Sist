import { Global, Module } from "@nestjs/common";
import {
  ENGINE_VERSION,
  ENGINE_VERSION_TOKEN,
  INSTALLED_MODULES,
  INSTALLED_MODULES_TOKEN,
} from "./installed";
import { ModulesController } from "./modules.controller";
import { ModulesService } from "./modules.service";

/**
 * Global porque o AuthGuard depende do ModulesService para responder "este
 * modulo esta ativo para esta empresa?", e o guard e global.
 *
 * Os dois TOKENS tambem sao exportados, e nao apenas o servico: o licenciamento
 * precisa da lista de modulos instalados e da versao do kernel, e `@Global()`
 * sozinho nao publica o que o modulo nao exporta. Sem isto, o LicensingModule
 * teria de importar este - e este ja depende daquele, pelo controlador de
 * navegacao, o que fecharia um ciclo entre modulos.
 */
@Global()
@Module({
  controllers: [ModulesController],
  providers: [
    { provide: INSTALLED_MODULES_TOKEN, useValue: INSTALLED_MODULES },
    { provide: ENGINE_VERSION_TOKEN, useValue: ENGINE_VERSION },
    ModulesService,
  ],
  exports: [ModulesService, INSTALLED_MODULES_TOKEN, ENGINE_VERSION_TOKEN],
})
export class ModulesModule {}
