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
import {
  cashMovementSchema,
  closeSessionSchema,
  createTerminalSchema,
  listSessionsSchema,
  lookupProductSchema,
  openSessionSchema,
  posSettingsSchema,
  quickSaleSchema,
  updateTerminalSchema,
  type CashMovementInput,
  type CloseSessionInput,
  type CreateTerminalInput,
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
  constructor(private readonly caixa: CaixaService) {}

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
   * O DESCONTO exige a mesma permissao que Vendas exige, e nao a de vender.
   * Sem esta conferencia o balcao seria a porta dos fundos: quem opera o caixa
   * tem `pos.sale.register` por padrao, e concederia pelo PDV o desconto que a
   * rota de Vendas recusa com 403 - uma permissao com piso em gerencia,
   * contornada por outro modulo.
   */
  @Post("sessions/:sessionId/sales")
  @RequiresPermission("pos.sale.register")
  vender(
    @Ctx() ctx: RequestContext,
    @Param("sessionId", ParseUUIDPipe) sessionId: string,
    @Body(new ZodValidationPipe(quickSaleSchema)) corpo: QuickSaleInput,
    @Req() req: Request,
  ) {
    if (temDesconto(corpo) && !ctx.pode("sales.discount.grant")) {
      throw new ForbiddenException("Você não tem permissão para conceder desconto.");
    }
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

/**
 * O cupom carrega desconto - no total ou em qualquer item?
 *
 * Zero e ausencia sao a mesma coisa aqui, e string vazia tambem: um desconto de
 * "0" nao e concessao nenhuma, e exigir permissao por causa dele travaria o
 * balcao inteiro para quem so vende pelo preco de tabela.
 */
function temDesconto(cupom: QuickSaleInput): boolean {
  const positivo = (valor: string | null | undefined): boolean =>
    valor !== null && valor !== undefined && Number.parseFloat(valor) > 0;
  return positivo(cupom.discount) || cupom.items.some((item) => positivo(item.discount));
}
