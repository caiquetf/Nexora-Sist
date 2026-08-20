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
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { PartnersService, type Ator } from "../application/partners.service.js";
import {
  createPartnerSchema,
  listPartnersSchema,
  updatePartnerSchema,
  type CreatePartnerInput,
  type ListPartnersQuery,
  type UpdatePartnerInput,
} from "./partners.dto.js";

/**
 * Clientes e fornecedores.
 *
 * `@RequiresModule("registry")` em toda rota, e nao so no menu: o menu nao
 * protege nada - ele e desenhado pelo navegador, e o navegador e do cliente.
 * Quem recusa e o guard, aqui, com a empresa que desligou o modulo recebendo
 * `MODULE_NOT_ACTIVE` em vez de uma lista vazia que parece cadastro vazio.
 */
@Controller("registry/partners")
@RequiresModule("registry")
export class PartnersController {
  constructor(private readonly parceiros: PartnersService) {}

  @Get()
  @RequiresPermission("registry.partner.view")
  list(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listPartnersSchema)) consulta: ListPartnersQuery,
  ) {
    return this.parceiros.list(this.ator(ctx), consulta);
  }

  @Get(":partnerId")
  @RequiresPermission("registry.partner.view")
  get(@Ctx() ctx: RequestContext, @Param("partnerId", ParseUUIDPipe) partnerId: string) {
    return this.parceiros.get(this.ator(ctx), partnerId);
  }

  @Post()
  @RequiresPermission("registry.partner.manage")
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createPartnerSchema)) corpo: CreatePartnerInput,
    @Req() req: Request,
  ) {
    return this.parceiros.create(this.ator(ctx, req), corpo);
  }

  @Patch(":partnerId")
  @RequiresPermission("registry.partner.manage")
  update(
    @Ctx() ctx: RequestContext,
    @Param("partnerId", ParseUUIDPipe) partnerId: string,
    @Body(new ZodValidationPipe(updatePartnerSchema)) corpo: UpdatePartnerInput,
    @Req() req: Request,
  ) {
    return this.parceiros.update(this.ator(ctx, req), partnerId, corpo);
  }

  /**
   * Remocao LOGICA.
   *
   * Cadastro se desativa; movimento se estorna. Apagar de verdade quebraria
   * toda venda, compra e nota que apontam para este parceiro - e o historico e
   * justamente o que ninguem pode perder.
   */
  @Delete(":partnerId")
  @RequiresPermission("registry.partner.manage")
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Ctx() ctx: RequestContext,
    @Param("partnerId", ParseUUIDPipe) partnerId: string,
    @Req() req: Request,
  ) {
    await this.parceiros.remove(this.ator(ctx, req), partnerId);
  }

  /**
   * Quem esta agindo, e de onde.
   *
   * IP e agente vao para a trilha de auditoria. Numa consulta eles nao entram:
   * leitura nao se audita linha a linha - o volume afogaria a trilha e
   * esconderia o que importa (ARCHITECTURE.md 5.4).
   */
  private ator(ctx: RequestContext, req?: Request): Ator {
    return {
      companyId: ctx.companyId,
      userId: ctx.userId,
      ...(req?.ip ? { ipAddress: req.ip } : {}),
      ...(req?.get("user-agent") ? { userAgent: req.get("user-agent")! } : {}),
    };
  }
}
