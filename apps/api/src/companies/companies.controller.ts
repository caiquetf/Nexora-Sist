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
import {
  booleanoDeQueryCom,
  createBranchSchema,
  createCompanySchema,
  updateBranchSchema,
  updateCompanySchema,
  type CreateBranchInput,
  type CreateCompanyInput,
  type UpdateBranchInput,
  type UpdateCompanyInput,
} from "@nexora/contracts";
import { z } from "zod";
import { RequiresPermission } from "../auth/permissions.decorator";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { Ctx, type RequestContext } from "../context/request-context";
import { CompaniesService } from "./companies.service";

// `booleanoDeQueryCom` e nao `z.coerce.boolean()`: `Boolean("false")` e `true`,
// entao `?includeInactive=false` ligava o filtro que pedia para desligar.
const listBranchesQuery = z.object({ includeInactive: booleanoDeQueryCom(false) });

@Controller("companies")
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  /** A empresa do contexto. Nunca uma lista: cada sessao opera UMA empresa. */
  @Get("current")
  @RequiresPermission("core.company.view")
  current(@Ctx() ctx: RequestContext) {
    return this.companies.current(ctx.companyId);
  }

  @Get("seats")
  @RequiresPermission("core.company.view")
  seats(@Ctx() ctx: RequestContext) {
    return this.companies.seats(ctx.companyId);
  }

  @Patch("current")
  @RequiresPermission("core.company.manage")
  update(
    @Body(new ZodValidationPipe(updateCompanySchema)) body: UpdateCompanyInput,
    @Ctx() ctx: RequestContext,
    @Req() request: Request,
  ) {
    return this.companies.update(ctx.companyId, ctx.userId, body, { ipAddress: request.ip });
  }

  /**
   * Cria uma empresa nova na instalacao.
   *
   * Exige `core.company.lifecycle`, que e do OWNER e nao concedivel: criar
   * empresa e ato da instalacao, nao administracao da empresa atual - e consome
   * um assento contratado. `core.company.manage`, que um admin tem, cuida da
   * empresa em que ele ja esta.
   */
  @Post()
  @RequiresPermission("core.company.lifecycle")
  create(
    @Body(new ZodValidationPipe(createCompanySchema)) body: CreateCompanyInput,
    @Ctx() ctx: RequestContext,
    @Req() request: Request,
  ) {
    return this.companies.create(ctx.userId, body, { ipAddress: request.ip });
  }

  @Get("current/branches")
  @RequiresPermission("core.company.view")
  listBranches(
    @Query(new ZodValidationPipe(listBranchesQuery)) query: { includeInactive: boolean },
    @Ctx() ctx: RequestContext,
  ) {
    return this.companies.listBranches(ctx.companyId, query.includeInactive);
  }

  @Post("current/branches")
  @RequiresPermission("core.company.manage")
  createBranch(
    @Body(new ZodValidationPipe(createBranchSchema)) body: CreateBranchInput,
    @Ctx() ctx: RequestContext,
    @Req() request: Request,
  ) {
    return this.companies.createBranch(ctx.companyId, ctx.userId, body, {
      ipAddress: request.ip,
    });
  }

  @Patch("current/branches/:branchId")
  @RequiresPermission("core.company.manage")
  updateBranch(
    @Param("branchId", ParseUUIDPipe) branchId: string,
    @Body(new ZodValidationPipe(updateBranchSchema)) body: UpdateBranchInput,
    @Ctx() ctx: RequestContext,
    @Req() request: Request,
  ) {
    return this.companies.updateBranch(ctx.companyId, ctx.userId, branchId, body, {
      ipAddress: request.ip,
    });
  }
}
