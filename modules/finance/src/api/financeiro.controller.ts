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
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { ContasService, type Ator } from "../application/contas.service.js";
import { LancamentosService } from "../application/lancamentos.service.js";
import { PreferenciasService } from "../application/preferencias.service.js";
import { ConciliacaoService } from "../application/conciliacao.service.js";
import { RelatoriosService } from "../application/relatorios.service.js";
import { TitulosService } from "../application/titulos.service.js";
import {
  cancelDocumentSchema,
  cashFlowSchema,
  createAccountSchema,
  createBankAccountSchema,
  createCostCenterSchema,
  createDocumentSchema,
  importStatementSchema,
  matchStatementSchema,
  reconciliationSchema,
  defaultAccountsSchema,
  createEntrySchema,
  listDocumentsSchema,
  listEntriesSchema,
  reverseEntrySchema,
  reverseSettlementSchema,
  settleDocumentSchema,
  trialBalanceSchema,
  type CancelDocumentInput,
  type CashFlowQuery,
  type CreateAccountInput,
  type CreateBankAccountInput,
  type CreateDocumentInput,
  type ImportStatementInput,
  type MatchStatementInput,
  type ReconciliationQuery,
  type DefaultAccountsInput,
  type ListDocumentsQuery,
  type ReverseSettlementInput,
  type SettleDocumentInput,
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
    private readonly titulos: TitulosService,
    private readonly preferencias: PreferenciasService,
    private readonly relatorios: RelatoriosService,
    private readonly conciliacao: ConciliacaoService,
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

  /**
   * As contas PADRAO da empresa.
   *
   * Decidem qual conta a emissao automatica usa quando uma venda vira titulo.
   * Sem elas configuradas a venda acontece e nao gera titulo - e o `doctor`
   * aponta a venda sem titulo, em vez de a venda falhar.
   */
  @Get("preferences/accounts")
  @RequiresPermission("finance.entry.view")
  contasPadrao(@Ctx() ctx: RequestContext) {
    return this.preferencias.contasPadrao(this.ator(ctx));
  }

  @Post("preferences/accounts")
  @HttpCode(200)
  @RequiresPermission("finance.account.manage")
  async definirContasPadrao(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(defaultAccountsSchema)) corpo: DefaultAccountsInput,
    @Req() req: Request,
  ) {
    await this.preferencias.definir(this.ator(ctx, req), corpo);
    return this.preferencias.contasPadrao(this.ator(ctx));
  }

  // -------------------------------------------------------------------------
  // Titulos a pagar e a receber
  // -------------------------------------------------------------------------

  @Get("documents")
  @RequiresPermission("finance.entry.view")
  listarTitulos(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listDocumentsSchema)) consulta: ListDocumentsQuery,
  ) {
    return this.titulos.listar(this.ator(ctx), consulta);
  }

  @Get("documents/:documentId")
  @RequiresPermission("finance.entry.view")
  detalheDoTitulo(
    @Ctx() ctx: RequestContext,
    @Param("documentId", ParseUUIDPipe) documentId: string,
  ) {
    return this.titulos.detalhe(this.ator(ctx), documentId);
  }

  @Post("documents")
  @RequiresPermission("finance.entry.post")
  emitir(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createDocumentSchema)) corpo: CreateDocumentInput,
    @Req() req: Request,
  ) {
    return this.titulos.emitir(this.ator(ctx, req), corpo);
  }

  @Post("documents/:documentId/settlements")
  @RequiresPermission("finance.entry.post")
  baixar(
    @Ctx() ctx: RequestContext,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Body(new ZodValidationPipe(settleDocumentSchema)) corpo: SettleDocumentInput,
    @Req() req: Request,
  ) {
    return this.titulos.baixar(this.ator(ctx, req), documentId, corpo);
  }

  /** `POST .../reversals`: nada e removido, nasce o inverso. */
  @Post("documents/:documentId/settlements/reversals")
  @RequiresPermission("finance.entry.reverse")
  estornarBaixa(
    @Ctx() ctx: RequestContext,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Body(new ZodValidationPipe(reverseSettlementSchema)) corpo: ReverseSettlementInput,
    @Req() req: Request,
  ) {
    return this.titulos.estornarBaixa(
      this.ator(ctx, req),
      documentId,
      corpo.settlementId,
      corpo.reason,
    );
  }

  @Post("documents/:documentId/cancellation")
  @RequiresPermission("finance.entry.reverse")
  cancelarTitulo(
    @Ctx() ctx: RequestContext,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Body(new ZodValidationPipe(cancelDocumentSchema)) corpo: CancelDocumentInput,
    @Req() req: Request,
  ) {
    return this.titulos.cancelar(this.ator(ctx, req), documentId, corpo.reason);
  }

  @Get("bank-accounts")
  @RequiresPermission("finance.entry.view")
  listarContasBancarias(@Ctx() ctx: RequestContext) {
    return this.titulos.listarContasBancarias(this.ator(ctx));
  }

  @Post("bank-accounts")
  @RequiresPermission("finance.account.manage")
  criarContaBancaria(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createBankAccountSchema)) corpo: CreateBankAccountInput,
    @Req() req: Request,
  ) {
    return this.titulos.criarContaBancaria(this.ator(ctx, req), corpo);
  }

  /**
   * Fluxo de caixa: o que ja entrou e saiu, e o que esta por vir.
   *
   * O realizado sai das BAIXAS, e nao do razao: o razao tem lancamentos que nao
   * sao caixa - depreciacao, provisao -, e some-los daria um numero que nao
   * corresponde a extrato nenhum.
   */
  @Get("cash-flow")
  @RequiresPermission("finance.entry.view")
  fluxoDeCaixa(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(cashFlowSchema)) consulta: CashFlowQuery,
  ) {
    return this.relatorios.fluxoDeCaixa(this.ator(ctx), consulta);
  }

  /**
   * O `doctor`: procura o que nao deveria existir.
   *
   * Confere invariantes que o banco ja garante, e isso nao e redundancia
   * inutil: gatilho desabilitado numa restauracao, migracao de sistema antigo e
   * `psql` na mao sao caminhos reais por onde dado ruim chega a producao.
   */
  @Get("doctor")
  @RequiresPermission("finance.entry.view")
  doctor(@Ctx() ctx: RequestContext) {
    return this.relatorios.doctor(this.ator(ctx));
  }

  // -------------------------------------------------------------------------
  // Conciliacao bancaria
  // -------------------------------------------------------------------------

  /**
   * Importa o extrato. Reimportar o mesmo arquivo NAO duplica: a unicidade de
   * (empresa, conta, identificador do banco) mora no banco de dados.
   */
  @Post("bank-accounts/:bankAccountId/statement")
  @RequiresPermission("finance.entry.post")
  importarExtrato(
    @Ctx() ctx: RequestContext,
    @Param("bankAccountId", ParseUUIDPipe) bankAccountId: string,
    @Body(new ZodValidationPipe(importStatementSchema)) corpo: ImportStatementInput,
    @Req() req: Request,
  ) {
    return this.conciliacao.importar(this.ator(ctx, req), bankAccountId, corpo);
  }

  /**
   * O relatorio nos DOIS sentidos: o que o banco mostra e ninguem lancou, e o
   * que foi lancado e o banco nao mostra.
   */
  @Get("bank-accounts/:bankAccountId/reconciliation")
  @RequiresPermission("finance.entry.view")
  conciliar(
    @Ctx() ctx: RequestContext,
    @Param("bankAccountId", ParseUUIDPipe) bankAccountId: string,
    @Query(new ZodValidationPipe(reconciliationSchema)) consulta: ReconciliationQuery,
  ) {
    return this.conciliacao.relatorio(this.ator(ctx), bankAccountId, consulta);
  }

  /** Casamento manual, para quando havia mais de uma candidata. */
  @Post("reconciliation/matches")
  @HttpCode(200)
  @RequiresPermission("finance.entry.post")
  async casar(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(matchStatementSchema)) corpo: MatchStatementInput,
    @Req() req: Request,
  ) {
    await this.conciliacao.casar(this.ator(ctx, req), corpo.statementLineId, corpo.settlementId);
    return { ok: true };
  }

  @Post("reconciliation/matches/:statementLineId/removal")
  @HttpCode(200)
  @RequiresPermission("finance.entry.post")
  async descasar(
    @Ctx() ctx: RequestContext,
    @Param("statementLineId", ParseUUIDPipe) statementLineId: string,
    @Req() req: Request,
  ) {
    await this.conciliacao.descasar(this.ator(ctx, req), statementLineId);
    return { ok: true };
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
