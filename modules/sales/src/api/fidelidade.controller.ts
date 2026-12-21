import {
  Ctx,
  RequiresModule,
  RequiresPermission,
  ZodValidationPipe,
  type RequestContext,
} from "@nexora/api-kit";
import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query } from "@nestjs/common";
import { FidelidadeService } from "../application/fidelidade.service.js";
import type { Ator } from "../application/vendas.service.js";
import {
  listLoyaltyCardsSchema,
  loyaltyProgramSchema,
  type ListLoyaltyCardsQuery,
  type LoyaltyProgramInput,
} from "./vendas.dto.js";

/**
 * Cartao fidelidade.
 *
 * Ver o cartao e de quem vende: o caixa precisa dizer ao cliente quantos selos
 * ele tem. Mudar a regra (quanto vale o selo, quanto vale o premio) e decisao
 * sobre o resultado da loja - `sales.loyalty.manage`, piso gerente.
 *
 * Nao ha rota para lancar selo a mao: o selo nasce da venda concluida, e o
 * premio, da venda que o usa. Um selo "de cortesia" sem venda seria o cartao
 * de papel de volta.
 */
@Controller("sales/loyalty")
@RequiresModule("sales")
export class FidelidadeController {
  constructor(private readonly fidelidade: FidelidadeService) {}

  @Get("program")
  @RequiresPermission("sales.order.view")
  programa(@Ctx() ctx: RequestContext) {
    return this.fidelidade.programa(ator(ctx));
  }

  @Put("program")
  @RequiresPermission("sales.loyalty.manage")
  definirPrograma(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(loyaltyProgramSchema)) corpo: LoyaltyProgramInput,
  ) {
    return this.fidelidade.definirPrograma(ator(ctx), corpo);
  }

  @Get("cards")
  @RequiresPermission("sales.order.view")
  cartoes(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listLoyaltyCardsSchema)) consulta: ListLoyaltyCardsQuery,
  ) {
    return this.fidelidade.cartoes(ator(ctx), consulta);
  }

  @Get("cards/:customerId")
  @RequiresPermission("sales.order.view")
  cartao(@Ctx() ctx: RequestContext, @Param("customerId", ParseUUIDPipe) customerId: string) {
    return this.fidelidade.cartao(ator(ctx), customerId);
  }

  @Get("cards/:customerId/entries")
  @RequiresPermission("sales.order.view")
  lancamentos(@Ctx() ctx: RequestContext, @Param("customerId", ParseUUIDPipe) customerId: string) {
    return this.fidelidade.lancamentos(ator(ctx), customerId);
  }
}

function ator(ctx: RequestContext): Ator {
  return { companyId: ctx.companyId, userId: ctx.userId };
}
