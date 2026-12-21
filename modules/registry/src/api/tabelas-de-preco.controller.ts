import {
  Ctx,
  RequiresModule,
  RequiresPermission,
  ZodValidationPipe,
  type RequestContext,
} from "@nexora/api-kit";
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from "@nestjs/common";
import type { Ator } from "../application/partners.service.js";
import { TabelasDePrecoService } from "../application/tabelas-de-preco.service.js";
import {
  createPriceTableSchema,
  partnerPriceTableSchema,
  priceTableItemSchema,
  updatePriceTableSchema,
  type CreatePriceTableInput,
  type PartnerPriceTableInput,
  type PriceTableItemInput,
  type UpdatePriceTableInput,
} from "./tabelas-de-preco.dto.js";

/**
 * Tabelas de preco.
 *
 * Ler com `product.view`: quem vende precisa saber o preco da paroquia. Mudar
 * - a tabela, o preco fixo, ou QUAL tabela um cliente usa - com
 * `product.manage`, a mesma de quem muda o preco do produto. Escolher a tabela
 * do cliente fica fora do PATCH de parceiro de proposito: aquele aceita
 * `partner.manage`, que o operador tem, e a tabela de revenda e desconto.
 */
@Controller("registry")
@RequiresModule("registry")
export class TabelasDePrecoController {
  constructor(private readonly tabelas: TabelasDePrecoService) {}

  @Get("price-tables")
  @RequiresPermission("registry.product.view")
  list(@Ctx() ctx: RequestContext) {
    return this.tabelas.list(ator(ctx));
  }

  @Get("price-tables/:tableId")
  @RequiresPermission("registry.product.view")
  get(@Ctx() ctx: RequestContext, @Param("tableId", ParseUUIDPipe) tableId: string) {
    return this.tabelas.get(ator(ctx), tableId);
  }

  @Post("price-tables")
  @RequiresPermission("registry.product.manage")
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createPriceTableSchema)) corpo: CreatePriceTableInput,
  ) {
    return this.tabelas.create(ator(ctx), corpo);
  }

  @Patch("price-tables/:tableId")
  @RequiresPermission("registry.product.manage")
  update(
    @Ctx() ctx: RequestContext,
    @Param("tableId", ParseUUIDPipe) tableId: string,
    @Body(new ZodValidationPipe(updatePriceTableSchema)) corpo: UpdatePriceTableInput,
  ) {
    return this.tabelas.update(ator(ctx), tableId, corpo);
  }

  @Put("price-tables/:tableId/items/:productId")
  @RequiresPermission("registry.product.manage")
  setItem(
    @Ctx() ctx: RequestContext,
    @Param("tableId", ParseUUIDPipe) tableId: string,
    @Param("productId", ParseUUIDPipe) productId: string,
    @Body(new ZodValidationPipe(priceTableItemSchema)) corpo: PriceTableItemInput,
  ) {
    return this.tabelas.definirItem(ator(ctx), tableId, productId, corpo.price);
  }

  @Delete("price-tables/:tableId/items/:productId")
  @RequiresPermission("registry.product.manage")
  removeItem(
    @Ctx() ctx: RequestContext,
    @Param("tableId", ParseUUIDPipe) tableId: string,
    @Param("productId", ParseUUIDPipe) productId: string,
  ) {
    return this.tabelas.removerItem(ator(ctx), tableId, productId);
  }

  @Put("partners/:partnerId/price-table")
  @RequiresPermission("registry.product.manage")
  setPartnerTable(
    @Ctx() ctx: RequestContext,
    @Param("partnerId", ParseUUIDPipe) partnerId: string,
    @Body(new ZodValidationPipe(partnerPriceTableSchema)) corpo: PartnerPriceTableInput,
  ) {
    return this.tabelas.definirDoCliente(ator(ctx), partnerId, corpo.priceTableId);
  }
}

function ator(ctx: RequestContext): Ator {
  return { companyId: ctx.companyId, userId: ctx.userId };
}
