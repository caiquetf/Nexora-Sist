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
  paymentDiscountSchema,
  userLimitSchema,
  type DefaultLimitInput,
  type PaymentDiscountInput,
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
    // O desconto de pagamento vai junto: o balcao precisa dele para oferecer
    // "no Pix ou no dinheiro, 10%", e ele vale para quem vende, seja quem for.
    const [limite, pagamento] = await Promise.all([
      this.vendas.limiteDe(ator(ctx)),
      this.vendas.regraDePagamento(ator(ctx)),
    ]);
    return {
      limitPercent: limite,
      paymentDiscountPercent: pagamento.percentual,
      paymentDiscountMethods: pagamento.formas,
    };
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

  @Put("payment")
  @RequiresPermission("sales.discount.manage")
  definirPagamento(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(paymentDiscountSchema)) corpo: PaymentDiscountInput,
  ) {
    return this.descontos.definirPagamento(
      ator(ctx),
      corpo.paymentDiscountPercent,
      corpo.paymentDiscountMethods,
    );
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
