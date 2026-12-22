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
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { CaixaService, type Ator } from "../application/caixa.service.js";
import { EsperaService } from "../application/espera.service.js";
import { ContaService } from "../application/conta.service.js";
import {
  accountAdjustSchema,
  accountLimitSchema,
  accountReceiptSchema,
  returnOnlySchema,
  type AccountAdjustInput,
  type AccountLimitInput,
  type AccountReceiptInput,
  type ReturnOnlyInput,
  cashMovementSchema,
  closeSessionSchema,
  createTerminalSchema,
  holdSaleSchema,
  listSessionsSchema,
  lookupProductSchema,
  openSessionSchema,
  posSettingsSchema,
  quickSaleSchema,
  updateTerminalSchema,
  type CashMovementInput,
  type CloseSessionInput,
  type CreateTerminalInput,
  type HoldSaleInput,
  type ListSessionsQuery,
  type LookupProductQuery,
  type OpenSessionInput,
  type PosSettingsInput,
  type QuickSaleInput,
  type UpdateTerminalInput,
} from "./caixa.dto.js";

/**
 * O PDV, pela borda HTTP.
 *
 * `@RequiresModule("pos")` na CLASSE, e nao rota a rota: esquecer o decorador
 * numa rota nova deixaria uma porta aberta que nada acusa - o menu continua
 * escondido, os outros testes continuam verdes, e so a rota esquecida responde
 * a empresa que desligou o modulo.
 */
@Controller("pos")
@RequiresModule("pos")
export class CaixaController {
  constructor(
    private readonly caixa: CaixaService,
    private readonly espera: EsperaService,
    private readonly conta: ContaService,
  ) {}

  // ---------------------------------------------------------------------------
  // Preferencias
  // ---------------------------------------------------------------------------

  @Get("settings")
  @RequiresPermission("pos.session.view")
  lerPreferencias(@Ctx() ctx: RequestContext) {
    return this.caixa.lerPreferencias(this.ator(ctx));
  }

  @Put("settings")
  @RequiresPermission("pos.terminal.manage")
  async definirPreferencias(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(posSettingsSchema)) corpo: PosSettingsInput,
    @Req() req: Request,
  ) {
    await this.caixa.definirPreferencias(
      this.ator(ctx, req),
      corpo.defaultCustomerId,
      corpo.differenceTolerance,
    );
    return this.caixa.lerPreferencias(this.ator(ctx));
  }

  // ---------------------------------------------------------------------------
  // Terminais
  // ---------------------------------------------------------------------------

  @Get("terminals")
  @RequiresPermission("pos.session.view")
  listarTerminais(@Ctx() ctx: RequestContext) {
    return this.caixa.listarTerminais(this.ator(ctx));
  }

  @Post("terminals")
  @RequiresPermission("pos.terminal.manage")
  criarTerminal(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createTerminalSchema)) corpo: CreateTerminalInput,
    @Req() req: Request,
  ) {
    return this.caixa.criarTerminal(this.ator(ctx, req), corpo);
  }

  @Put("terminals/:terminalId")
  @RequiresPermission("pos.terminal.manage")
  atualizarTerminal(
    @Ctx() ctx: RequestContext,
    @Param("terminalId", ParseUUIDPipe) terminalId: string,
    @Body(new ZodValidationPipe(updateTerminalSchema)) corpo: UpdateTerminalInput,
    @Req() req: Request,
  ) {
    return this.caixa.atualizarTerminal(this.ator(ctx, req), terminalId, corpo);
  }

  /**
   * A sessao ABERTA de um terminal, ou `null`.
   *
   * E a primeira pergunta da tela do balcao: "continuo o turno ou abro um
   * novo?". `null` no corpo, e nao 404: nao ha caixa aberto e uma resposta
   * legitima, e transformar isso em erro faria a tela tratar o normal como
   * excecao.
   */
  @Get("terminals/:terminalId/session")
  @RequiresPermission("pos.session.view")
  async sessaoDoTerminal(
    @Ctx() ctx: RequestContext,
    @Param("terminalId", ParseUUIDPipe) terminalId: string,
  ) {
    return { session: await this.caixa.sessaoAberta(this.ator(ctx), terminalId) };
  }

  // ---------------------------------------------------------------------------
  // Catalogo do balcao
  // ---------------------------------------------------------------------------

  /**
   * O produto pelo codigo bipado.
   *
   * Existe para a tela mostrar descricao e preco ANTES de fechar o cupom - sem
   * isso o operador so descobriria o total depois de finalizar, e conferir o
   * valor com o cliente na frente e metade do trabalho do balcao.
   *
   * `codigo` em QUERY, e nao em caminho: codigo de barras e SKU carregam barra,
   * ponto e espaco, e um caminho os quebraria em segmentos.
   */
  @Get("products")
  @RequiresPermission("pos.sale.register")
  produto(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(lookupProductSchema)) consulta: LookupProductQuery,
  ) {
    return this.caixa.produtoPorCodigo(this.ator(ctx), consulta.codigo);
  }

  // ---------------------------------------------------------------------------
  // Sessoes de caixa
  // ---------------------------------------------------------------------------

  @Get("sessions")
  @RequiresPermission("pos.session.view")
  listarSessoes(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listSessionsSchema)) consulta: ListSessionsQuery,
  ) {
    return this.caixa.listarSessoes(this.ator(ctx), consulta);
  }

  @Get("sessions/:sessionId")
  @RequiresPermission("pos.session.view")
  detalhe(@Ctx() ctx: RequestContext, @Param("sessionId", ParseUUIDPipe) sessionId: string) {
    return this.caixa.detalhe(this.ator(ctx), sessionId);
  }

  @Post("sessions")
  @RequiresPermission("pos.session.open")
  abrir(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(openSessionSchema)) corpo: OpenSessionInput,
    @Req() req: Request,
  ) {
    return this.caixa.abrir(this.ator(ctx, req), corpo);
  }

  /**
   * Sangria e suprimento.
   *
   * A PERMISSAO e por sentido: suprimento poe dinheiro na gaveta e qualquer
   * operador de caixa faz; sangria TIRA, e e o movimento que um desvio usaria.
   * O decorador cobre a rota com a permissao mais baixa das duas, e a segunda
   * conferencia usa `ctx.pode()` - que le a mesma matriz do guard.
   */
  @Post("sessions/:sessionId/movements")
  @RequiresPermission("pos.cash.supply")
  movimentar(
    @Ctx() ctx: RequestContext,
    @Param("sessionId", ParseUUIDPipe) sessionId: string,
    @Body(new ZodValidationPipe(cashMovementSchema)) corpo: CashMovementInput,
    @Req() req: Request,
  ) {
    if (corpo.kind === "withdrawal" && !ctx.pode("pos.cash.withdraw")) {
      throw new ForbiddenException("Você não tem permissão para fazer sangria.");
    }
    return this.caixa.movimentar(this.ator(ctx, req), sessionId, corpo);
  }

  /**
   * A venda rapida: cupom, pagamento e troco, num passo so.
   *
   * O DESCONTO e conferido em Vendas, pela porta: o limite de quem opera o
   * caixa e o teto de cada produto valem aqui exatamente como no orcamento. Uma
   * conferencia propria do balcao seria a segunda regra para divergir da
   * primeira - e foi assim que, antes, o preco digitado passava livre nos dois.
   */
  @Post("sessions/:sessionId/sales")
  @RequiresPermission("pos.sale.register")
  vender(
    @Ctx() ctx: RequestContext,
    @Param("sessionId", ParseUUIDPipe) sessionId: string,
    @Body(new ZodValidationPipe(quickSaleSchema)) corpo: QuickSaleInput,
    @Req() req: Request,
  ) {
    return this.caixa.vender(this.ator(ctx, req), sessionId, corpo);
  }

  /**
   * O fechamento, com a gaveta contada.
   *
   * Rota propria, e nao um `PATCH` de status: fechar nao e mudar um campo - e
   * apurar a conferencia do turno e grava-la como fato daquele fechamento.
   */
  @Post("sessions/:sessionId/close")
  @RequiresPermission("pos.session.close")
  fechar(
    @Ctx() ctx: RequestContext,
    @Param("sessionId", ParseUUIDPipe) sessionId: string,
    @Body(new ZodValidationPipe(closeSessionSchema)) corpo: CloseSessionInput,
    @Req() req: Request,
  ) {
    return this.caixa.fechar(this.ator(ctx, req), sessionId, corpo);
  }

  /**
   * As vendas do turno, para o monitor do caixa.
   *
   * Mesma permissao de ver a ficha do turno: e a mesma informacao, venda a
   * venda em vez de somada.
   */
  @Get("sessions/:sessionId/sales")
  @RequiresPermission("pos.session.view")
  vendasDoTurno(@Ctx() ctx: RequestContext, @Param("sessionId", ParseUUIDPipe) sessionId: string) {
    return this.caixa.vendasDoTurno(this.ator(ctx), sessionId);
  }

  // ---------------------------------------------------------------------------
  // Vendas em espera
  // ---------------------------------------------------------------------------
  //
  // A permissao e a de vender: guardar e retomar sao parte de atender o
  // cliente, e quem bipa precisa fazer os dois sem chamar ninguem.

  @Get("terminals/:terminalId/held-sales")
  @RequiresPermission("pos.sale.register")
  listarEmEspera(
    @Ctx() ctx: RequestContext,
    @Param("terminalId", ParseUUIDPipe) terminalId: string,
  ) {
    return this.espera.listar(this.ator(ctx), terminalId);
  }

  @Post("terminals/:terminalId/held-sales")
  @RequiresPermission("pos.sale.register")
  guardarEmEspera(
    @Ctx() ctx: RequestContext,
    @Param("terminalId", ParseUUIDPipe) terminalId: string,
    @Body(new ZodValidationPipe(holdSaleSchema)) corpo: HoldSaleInput,
  ) {
    return this.espera.guardar(this.ator(ctx), terminalId, corpo);
  }

  /** Retomar apaga a venda em espera e a devolve para a tela, numa operacao so. */
  @Post("held-sales/:id/resume")
  @RequiresPermission("pos.sale.register")
  retomarEmEspera(@Ctx() ctx: RequestContext, @Param("id", ParseUUIDPipe) id: string) {
    return this.espera.retomar(this.ator(ctx), id);
  }

  /** Os orcamentos em aberto, para puxar no caixa. A permissao e a de vender. */
  @Get("quotes")
  @RequiresPermission("pos.sale.register")
  orcamentos(@Ctx() ctx: RequestContext) {
    return this.caixa.orcamentosAbertos(this.ator(ctx));
  }

  @Get("quotes/:quoteId")
  @RequiresPermission("pos.sale.register")
  orcamento(@Ctx() ctx: RequestContext, @Param("quoteId", ParseUUIDPipe) quoteId: string) {
    return this.caixa.orcamentoParaPuxar(this.ator(ctx), quoteId);
  }

  // ---------------------------------------------------------------------------
  // Troca e conta do cliente
  // ---------------------------------------------------------------------------

  /**
   * A troca em que o cliente nao leva nada: o que voltou vira credito na loja.
   * Com algo levado, a troca vai junto da venda (`exchange` em `/sales`).
   */
  @Post("sessions/:sessionId/exchanges")
  @RequiresPermission("pos.exchange.register")
  devolverParaCredito(
    @Ctx() ctx: RequestContext,
    @Param("sessionId", ParseUUIDPipe) sessionId: string,
    @Body(new ZodValidationPipe(returnOnlySchema)) corpo: ReturnOnlyInput,
    @Req() req: Request,
  ) {
    return this.conta.devolverParaCredito(this.ator(ctx, req), sessionId, corpo);
  }

  @Post("sessions/:sessionId/account-receipts")
  @RequiresPermission("pos.account.receive")
  receberCrediario(
    @Ctx() ctx: RequestContext,
    @Param("sessionId", ParseUUIDPipe) sessionId: string,
    @Body(new ZodValidationPipe(accountReceiptSchema)) corpo: AccountReceiptInput,
    @Req() req: Request,
  ) {
    return this.conta.receber(this.ator(ctx, req), sessionId, corpo);
  }

  /**
   * O saldo de UM cliente, para o caixa oferecer credito e crediario. A mesma
   * permissao de vender: o operador precisa saber se o cliente tem credito.
   */
  @Get("accounts/:customerId")
  @RequiresPermission("pos.sale.register")
  contaDoCliente(
    @Ctx() ctx: RequestContext,
    @Param("customerId", ParseUUIDPipe) customerId: string,
  ) {
    return this.conta.consultar(this.ator(ctx), customerId);
  }

  @Get("accounts")
  @RequiresPermission("pos.account.manage")
  listarContas(@Ctx() ctx: RequestContext) {
    return this.conta.listar(this.ator(ctx));
  }

  @Get("accounts/:customerId/entries")
  @RequiresPermission("pos.account.manage")
  extratoDaConta(
    @Ctx() ctx: RequestContext,
    @Param("customerId", ParseUUIDPipe) customerId: string,
  ) {
    return this.conta.extrato(this.ator(ctx), customerId);
  }

  @Put("accounts/:customerId/limit")
  @RequiresPermission("pos.account.manage")
  definirLimite(
    @Ctx() ctx: RequestContext,
    @Param("customerId", ParseUUIDPipe) customerId: string,
    @Body(new ZodValidationPipe(accountLimitSchema)) corpo: AccountLimitInput,
    @Req() req: Request,
  ) {
    return this.conta.definirLimite(this.ator(ctx, req), customerId, corpo.creditLimit);
  }

  @Post("accounts/:customerId/adjustments")
  @RequiresPermission("pos.account.manage")
  acertarConta(
    @Ctx() ctx: RequestContext,
    @Param("customerId", ParseUUIDPipe) customerId: string,
    @Body(new ZodValidationPipe(accountAdjustSchema)) corpo: AccountAdjustInput,
    @Req() req: Request,
  ) {
    return this.conta.acertar(this.ator(ctx, req), customerId, corpo);
  }

  /** O escopo vem do TOKEN, nunca do corpo nem da query. */
  private ator(ctx: RequestContext, req?: Request): Ator {
    return {
      companyId: ctx.companyId,
      userId: ctx.userId,
      ...(req?.ip ? { ipAddress: req.ip } : {}),
      ...(req?.get("user-agent") ? { userAgent: req.get("user-agent")! } : {}),
    };
  }
}
