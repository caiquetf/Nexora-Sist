import {
  Ctx,
  RequiresModule,
  RequiresPermission,
  ZodValidationPipe,
  type RequestContext,
} from "@nexora/api-kit";
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { ContasService, type Ator } from "../application/contas.service.js";
import { LancamentosService } from "../application/lancamentos.service.js";
import {
  createAccountSchema,
  createCostCenterSchema,
  createEntrySchema,
  listEntriesSchema,
  reverseEntrySchema,
  trialBalanceSchema,
  type CreateAccountInput,
  type CreateCostCenterInput,
  type CreateEntryInput,
  type ListEntriesQuery,
  type ReverseEntryInput,
  type TrialBalanceQuery,
} from "./financeiro.dto.js";

/**
 * Financeiro, pela borda HTTP.
 *
 * `@RequiresModule("finance")` na CLASSE, e nao rota a rota: esquecer o
 * decorador numa rota nova deixaria uma porta aberta que nada acusa.
 *
 * Nao ha rota de PUT nem de DELETE para lancamento, e a ausencia e a regra: o
 * razao e append-only. Corrigir e estornar, e o estorno tem rota propria.
 */
@Controller("finance")
@RequiresModule("finance")
export class FinanceiroController {
  constructor(
    private readonly contas: ContasService,
    private readonly lancamentos: LancamentosService,
  ) {}

  @Get("accounts")
  @RequiresPermission("finance.entry.view")
  listarContas(@Ctx() ctx: RequestContext) {
    return this.contas.listar(this.ator(ctx));
  }

  @Post("accounts")
  @RequiresPermission("finance.account.manage")
  criarConta(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createAccountSchema)) corpo: CreateAccountInput,
    @Req() req: Request,
  ) {
    return this.contas.criar(this.ator(ctx, req), corpo);
  }

  @Get("cost-centers")
  @RequiresPermission("finance.entry.view")
  listarCentros(@Ctx() ctx: RequestContext) {
    return this.contas.listarCentros(this.ator(ctx));
  }

  @Post("cost-centers")
  @RequiresPermission("finance.account.manage")
  criarCentro(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createCostCenterSchema)) corpo: CreateCostCenterInput,
    @Req() req: Request,
  ) {
    return this.contas.criarCentro(this.ator(ctx, req), corpo);
  }

  @Get("entries")
  @RequiresPermission("finance.entry.view")
  listar(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listEntriesSchema)) consulta: ListEntriesQuery,
  ) {
    return this.lancamentos.listar(this.ator(ctx), consulta);
  }

  @Get("entries/:entryId")
  @RequiresPermission("finance.entry.view")
  detalhe(@Ctx() ctx: RequestContext, @Param("entryId", ParseUUIDPipe) entryId: string) {
    return this.lancamentos.detalhe(this.ator(ctx), entryId);
  }

  @Post("entries")
  @RequiresPermission("finance.entry.post")
  lancar(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createEntrySchema)) corpo: CreateEntryInput,
    @Req() req: Request,
  ) {
    return this.lancamentos.lancar(this.ator(ctx, req), corpo);
  }

  /**
   * `POST .../reversals`, e nao `DELETE .../entries/:id`.
   *
   * O verbo diz a verdade: nada e removido. Nasce um lancamento novo, inverso,
   * e os dois ficam no razao.
   */
  @Post("entries/:entryId/reversals")
  @RequiresPermission("finance.entry.reverse")
  estornar(
    @Ctx() ctx: RequestContext,
    @Param("entryId", ParseUUIDPipe) entryId: string,
    @Body(new ZodValidationPipe(reverseEntrySchema)) corpo: ReverseEntryInput,
    @Req() req: Request,
  ) {
    return this.lancamentos.estornar(this.ator(ctx, req), entryId, corpo.reason);
  }

  @Get("trial-balance")
  @RequiresPermission("finance.entry.view")
  balancete(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(trialBalanceSchema)) consulta: TrialBalanceQuery,
  ) {
    return this.lancamentos.balancete(this.ator(ctx), consulta);
  }

  /** O escopo vem do TOKEN, nunca do corpo nem da query. */
  private ator(ctx: RequestContext, req?: Request): Ator {
    return {
      companyId: ctx.companyId,
      userId: ctx.userId,
      ...(req?.ip ? { ipAddress: req.ip } : {}),
    };
  }
}
