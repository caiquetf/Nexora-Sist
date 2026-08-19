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
 */
@Global()
@Module({
  controllers: [ModulesController],
  providers: [
    { provide: INSTALLED_MODULES_TOKEN, useValue: INSTALLED_MODULES },
    { provide: ENGINE_VERSION_TOKEN, useValue: ENGINE_VERSION },
    ModulesService,
  ],
  exports: [ModulesService],
})
export class ModulesModule {}
