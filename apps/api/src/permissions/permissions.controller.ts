import { Body, Controller, Get, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import { updatePermissionsSchema, type UpdatePermissionsInput } from "@nexora/contracts";
import { RequiresPermission } from "../auth/permissions.decorator";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { Ctx, type RequestContext } from "../context/request-context";
import { RequiresLicense } from "../licensing/license.decorators";
import { PermissionsService } from "./permissions.service";

@Controller("permissions")
export class PermissionsController {
  constructor(private readonly permissions: PermissionsService) {}

  /**
   * A matriz.
   *
   * Leitura, e portanto sem exigencia de estado de licenca: entender quem pode o
   * que e diagnostico, e numa instalacao com licenca vencida e justamente o que
   * o suporte pergunta primeiro.
   */
  @Get()
  @RequiresPermission("core.permission.view")
  matrix(@Ctx() ctx: RequestContext) {
    return this.permissions.matrix(ctx.companyId);
  }

  /**
   * Substitui a matriz inteira.
   *
   * `PUT`, e nao `PATCH`: a tela mostra tudo e salva tudo, e um envio parcial
   * criaria a duvida de se a chave ausente foi removida ou apenas nao foi tocada.
   *
   * Exige `core.permission.manage`, que e do owner e FIXA - se fosse concedivel,
   * um owner poderia revogar de si mesmo a capacidade de corrigir qualquer
   * concessao, inclusive essa. E exige a licenca em estado que permita
   * CONFIGURAR: em RESTRITO a operacao diaria segue, mas configuracao nao.
   */
  @Put()
  @RequiresPermission("core.permission.manage")
  @RequiresLicense("canConfigure")
  update(
    @Body(new ZodValidationPipe(updatePermissionsSchema)) body: UpdatePermissionsInput,
    @Ctx() ctx: RequestContext,
    @Req() request: Request,
  ) {
    return this.permissions.update(ctx.companyId, ctx.userId, body, { ipAddress: request.ip });
  }
}
