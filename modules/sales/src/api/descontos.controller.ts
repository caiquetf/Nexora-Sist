import {
  Ctx,
  RequiresModule,
  RequiresPermission,
  ZodValidationPipe,
  type RequestContext,
} from "@nexora/api-kit";
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Put } from "@nestjs/common";
import { DescontosService } from "../application/descontos.service.js";
import { VendasService, type Ator } from "../application/vendas.service.js";
import {
  defaultLimitSchema,
  userLimitSchema,
  type DefaultLimitInput,
  type UserLimitInput,
} from "./vendas.dto.js";

/**
 * Limites de desconto.
 *
 * Configurar e `sales.discount.manage` (piso gerente). Saber o PROPRIO limite
 * e de quem vende: a tela mostra "seu limite: 5%" ao lado do campo de desconto,
 * para a recusa nao ser surpresa.
 */
@Controller("sales/discount-policy")
@RequiresModule("sales")
export class DescontosController {
  constructor(
    private readonly descontos: DescontosService,
    private readonly vendas: VendasService,
  ) {}

  @Get("me")
  @RequiresPermission("sales.order.view")
  async meu(@Ctx() ctx: RequestContext) {
    return { limitPercent: await this.vendas.limiteDe(ator(ctx)) };
  }

  @Get()
  @RequiresPermission("sales.discount.manage")
  politica(@Ctx() ctx: RequestContext) {
    return this.descontos.politica(ator(ctx));
  }

  @Put()
  @RequiresPermission("sales.discount.manage")
  definirPadrao(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(defaultLimitSchema)) corpo: DefaultLimitInput,
  ) {
    return this.descontos.definirPadrao(ator(ctx), corpo.defaultLimitPercent);
  }

  @Put("users/:userId")
  @RequiresPermission("sales.discount.manage")
  definirDaPessoa(
    @Ctx() ctx: RequestContext,
    @Param("userId", ParseUUIDPipe) userId: string,
    @Body(new ZodValidationPipe(userLimitSchema)) corpo: UserLimitInput,
  ) {
    return this.descontos.definirDaPessoa(ator(ctx), userId, corpo.limitPercent);
  }

  @Delete("users/:userId")
  @RequiresPermission("sales.discount.manage")
  voltarAoPadrao(@Ctx() ctx: RequestContext, @Param("userId", ParseUUIDPipe) userId: string) {
    return this.descontos.voltarAoPadrao(ator(ctx), userId);
  }
}

function ator(ctx: RequestContext): Ator {
  return { companyId: ctx.companyId, userId: ctx.userId };
}
