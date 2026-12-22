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
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { CadastrosService, type Ator } from "../application/cadastros.service.js";
import { CobrancasService } from "../application/cobrancas.service.js";
import { LicencasService } from "../application/licencas.service.js";
import {
  cancelChargeSchema,
  createChargeSchema,
  createClientSchema,
  createInstallationSchema,
  createPlanSchema,
  draftLicenseSchema,
  listChargesSchema,
  listClientsSchema,
  payChargeSchema,
  recordLicenseSchema,
  updateClientSchema,
  updateInstallationSchema,
  updatePlanSchema,
  type CancelChargeInput,
  type CreateChargeInput,
  type CreateClientInput,
  type CreateInstallationInput,
  type CreatePlanInput,
  type DraftLicenseInput,
  type ListChargesQuery,
  type ListClientsQuery,
  type PayChargeInput,
  type RecordLicenseInput,
  type UpdateClientInput,
  type UpdateInstallationInput,
  type UpdatePlanInput,
} from "./central.dto.js";

/**
 * A Central de Licencas pela borda HTTP.
 *
 * Tres permissoes, separadas pelo estrago possivel: VER a carteira, MEXER no
 * cadastro e nas cobrancas, e EMITIR licenca - a ultima libera o sistema de
 * alguem, e fica com o dono por padrao.
 */
@Controller("central")
@RequiresModule("central")
export class CentralController {
  constructor(
    private readonly cadastros: CadastrosService,
    private readonly licencas: LicencasService,
    private readonly cobrancasSvc: CobrancasService,
  ) {}

  @Get("dashboard")
  @RequiresPermission("central.license.view")
  dashboard(@Ctx() ctx: RequestContext) {
    return this.cobrancasSvc.painel(ator(ctx));
  }

  @Get("modules")
  @RequiresPermission("central.license.view")
  modules() {
    return this.cadastros.vendaveis();
  }

  // --- planos -------------------------------------------------------------

  @Get("plans")
  @RequiresPermission("central.license.view")
  listPlans(@Ctx() ctx: RequestContext) {
    return this.cadastros.listPlans(ator(ctx));
  }

  @Post("plans")
  @RequiresPermission("central.license.manage")
  createPlan(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createPlanSchema)) corpo: CreatePlanInput,
    @Req() req: Request,
  ) {
    return this.cadastros.createPlan(ator(ctx, req), corpo);
  }

  @Patch("plans/:id")
  @RequiresPermission("central.license.manage")
  updatePlan(
    @Ctx() ctx: RequestContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updatePlanSchema)) corpo: UpdatePlanInput,
    @Req() req: Request,
  ) {
    return this.cadastros.updatePlan(ator(ctx, req), id, corpo);
  }

  // --- clientes -----------------------------------------------------------

  @Get("clients")
  @RequiresPermission("central.license.view")
  listClients(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listClientsSchema)) consulta: ListClientsQuery,
  ) {
    return this.cadastros.listClients(ator(ctx), consulta);
  }

  @Get("clients/:id")
  @RequiresPermission("central.license.view")
  getClient(@Ctx() ctx: RequestContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.cadastros.getClient(ator(ctx), id);
  }

  @Post("clients")
  @RequiresPermission("central.license.manage")
  createClient(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createClientSchema)) corpo: CreateClientInput,
    @Req() req: Request,
  ) {
    return this.cadastros.createClient(ator(ctx, req), corpo);
  }

  @Patch("clients/:id")
  @RequiresPermission("central.license.manage")
  updateClient(
    @Ctx() ctx: RequestContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateClientSchema)) corpo: UpdateClientInput,
    @Req() req: Request,
  ) {
    return this.cadastros.updateClient(ator(ctx, req), id, corpo);
  }

  // --- instalacoes e licencas ---------------------------------------------

  @Get("installations/:id")
  @RequiresPermission("central.license.view")
  getInstallation(@Ctx() ctx: RequestContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.cadastros.getInstallation(ator(ctx), id);
  }

  @Post("installations")
  @RequiresPermission("central.license.manage")
  createInstallation(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createInstallationSchema)) corpo: CreateInstallationInput,
    @Req() req: Request,
  ) {
    return this.cadastros.createInstallation(ator(ctx, req), corpo);
  }

  @Patch("installations/:id")
  @RequiresPermission("central.license.manage")
  updateInstallation(
    @Ctx() ctx: RequestContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateInstallationSchema)) corpo: UpdateInstallationInput,
    @Req() req: Request,
  ) {
    return this.cadastros.updateInstallation(ator(ctx, req), id, corpo);
  }

  /**
   * Monta o conteudo a assinar. Nao grava nada - mas exige a mesma permissao
   * de emitir, porque devolve o texto pronto para virar licenca.
   */
  @Post("installations/:id/licenses/draft")
  @RequiresPermission("central.license.issue")
  draft(
    @Ctx() ctx: RequestContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(draftLicenseSchema)) corpo: DraftLicenseInput,
  ) {
    return this.licencas.rascunho(ator(ctx), id, corpo);
  }

  @Post("installations/:id/licenses")
  @RequiresPermission("central.license.issue")
  record(
    @Ctx() ctx: RequestContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recordLicenseSchema)) corpo: RecordLicenseInput,
    @Req() req: Request,
  ) {
    return this.licencas.registrar(ator(ctx, req), id, corpo);
  }

  @Get("installations/:id/licenses/:licenseId")
  @RequiresPermission("central.license.view")
  async licenseText(
    @Ctx() ctx: RequestContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("licenseId", ParseUUIDPipe) licenseId: string,
  ) {
    return { envelope: await this.licencas.texto(ator(ctx), id, licenseId) };
  }

  // --- cobrancas ----------------------------------------------------------

  @Get("charges")
  @RequiresPermission("central.license.view")
  listCharges(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listChargesSchema)) consulta: ListChargesQuery,
  ) {
    return this.cobrancasSvc.list(ator(ctx), consulta);
  }

  @Post("charges")
  @RequiresPermission("central.license.manage")
  createCharge(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createChargeSchema)) corpo: CreateChargeInput,
    @Req() req: Request,
  ) {
    return this.cobrancasSvc.create(ator(ctx, req), corpo);
  }

  @Post("charges/:id/pay")
  @RequiresPermission("central.license.manage")
  pay(
    @Ctx() ctx: RequestContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(payChargeSchema)) corpo: PayChargeInput,
    @Req() req: Request,
  ) {
    return this.cobrancasSvc.pay(ator(ctx, req), id, corpo);
  }

  @Post("charges/:id/unpay")
  @RequiresPermission("central.license.manage")
  unpay(@Ctx() ctx: RequestContext, @Param("id", ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.cobrancasSvc.undoPayment(ator(ctx, req), id);
  }

  @Post("charges/:id/cancel")
  @RequiresPermission("central.license.manage")
  cancel(
    @Ctx() ctx: RequestContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cancelChargeSchema)) corpo: CancelChargeInput,
    @Req() req: Request,
  ) {
    return this.cobrancasSvc.cancel(ator(ctx, req), id, corpo);
  }
}

function ator(ctx: RequestContext, req?: Request): Ator {
  return {
    companyId: ctx.companyId,
    userId: ctx.userId,
    ...(req?.ip ? { ipAddress: req.ip } : {}),
    ...(req?.get("user-agent") ? { userAgent: req.get("user-agent")! } : {}),
  };
}
