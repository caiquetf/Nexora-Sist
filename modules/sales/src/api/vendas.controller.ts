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
import { VendasService, type Ator } from "../application/vendas.service.js";
import {
  createOrderSchema,
  depositSchema,
  expectedDateSchema,
  listOrdersSchema,
  transitionSchema,
  updateOrderSchema,
  type CreateOrderInput,
  type DepositInput,
  type ExpectedDateInput,
  type ListOrdersQuery,
  type TransitionInput,
  type UpdateOrderInput,
} from "./vendas.dto.js";

/**
 * Vendas, pela borda HTTP.
 *
 * `@RequiresModule("sales")` na CLASSE, e nao rota a rota: esquecer o decorador
 * numa rota nova deixaria uma porta aberta que nada acusa - o menu continua
 * escondido, os outros testes continuam verdes, e so a rota esquecida responde
 * a empresa que desligou o modulo.
 */
@Controller("sales")
@RequiresModule("sales")
export class VendasController {
  constructor(private readonly vendas: VendasService) {}

  @Get("orders")
  @RequiresPermission("sales.order.view")
  listar(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listOrdersSchema)) consulta: ListOrdersQuery,
  ) {
    return this.vendas.listar(this.ator(ctx), consulta);
  }

  @Get("orders/:orderId")
  @RequiresPermission("sales.order.view")
  detalhe(@Ctx() ctx: RequestContext, @Param("orderId", ParseUUIDPipe) orderId: string) {
    return this.vendas.detalhe(this.ator(ctx), orderId);
  }

  @Post("orders")
  @RequiresPermission("sales.order.create")
  criar(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createOrderSchema)) corpo: CreateOrderInput,
    @Req() req: Request,
  ) {
    this.exigirPermissaoDeDesconto(ctx, corpo);
    return this.vendas.criar(this.ator(ctx, req), corpo);
  }

  /**
   * `PUT`, e nao `PATCH`: o documento e substituido inteiro, itens inclusive.
   *
   * Um PATCH por item exigiria id estavel de cada linha na tela e um protocolo
   * de diferenca - e substituir e o que a tela realmente faz. O verbo diz isso.
   */
  @Put("orders/:orderId")
  @RequiresPermission("sales.order.create")
  atualizar(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(updateOrderSchema)) corpo: UpdateOrderInput,
    @Req() req: Request,
  ) {
    this.exigirPermissaoDeDesconto(ctx, corpo);
    // O servico recebe a permissao porque so ele ve o documento ANTERIOR: a
    // conferencia acima olha o que veio no corpo, e apagar um desconto ja
    // concedido chega como corpo sem desconto nenhum.
    return this.vendas.atualizar(
      this.ator(ctx, req),
      orderId,
      corpo,
      ctx.pode("sales.discount.grant"),
    );
  }

  /**
   * A mudanca de estado, numa rota so.
   *
   * `POST /orders/:id/transitions` em vez de `/confirm`, `/fulfill`, `/cancel`:
   * a regra de quais transicoes existem mora na tabela do dominio, e uma rota
   * por transicao faria a lista de rotas e a tabela divergirem no dia em que um
   * estado novo aparecesse.
   *
   * A PERMISSAO, porem, e por destino: confirmar e concluir sao operacao;
   * cancelar e devolver desfazem compromisso assumido com o cliente. O
   * decorador cobre a rota inteira, e o destino vem do CORPO - por isso a
   * segunda conferencia usa `ctx.pode()`, que le a mesma matriz do guard.
   */
  @Post("orders/:orderId/transitions")
  @RequiresPermission("sales.order.fulfill")
  mudarEstado(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(transitionSchema)) corpo: TransitionInput,
    @Req() req: Request,
  ) {
    if (corpo.to === "cancelled" || corpo.to === "returned") {
      if (!ctx.pode("sales.order.cancel")) {
        throw new ForbiddenException("Você não tem permissão para cancelar ou devolver vendas.");
      }
    }
    return this.vendas.mudarEstado(this.ator(ctx, req), orderId, corpo.to, corpo.reason);
  }

  /** Sinal da encomenda. Quem pode concluir a venda pode receber o sinal dela. */
  @Post("orders/:orderId/deposits")
  @RequiresPermission("sales.order.fulfill")
  receberSinal(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(depositSchema)) corpo: DepositInput,
    @Req() req: Request,
  ) {
    return this.vendas.lancarSinal(this.ator(ctx, req), orderId, "deposit", corpo);
  }

  /**
   * Devolver o sinal e dinheiro saindo do caixa: a mesma permissao de cancelar,
   * que tem piso em gerencia. Quem recebe nao e quem decide devolver.
   */
  @Post("orders/:orderId/deposit-refunds")
  @RequiresPermission("sales.order.cancel")
  devolverSinal(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(depositSchema)) corpo: DepositInput,
    @Req() req: Request,
  ) {
    return this.vendas.lancarSinal(this.ator(ctx, req), orderId, "refund", corpo);
  }

  @Put("orders/:orderId/expected-date")
  @RequiresPermission("sales.order.create")
  definirPrevisao(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(expectedDateSchema)) corpo: ExpectedDateInput,
    @Req() req: Request,
  ) {
    return this.vendas.definirPrevisao(this.ator(ctx, req), orderId, corpo.expectedDate ?? null);
  }

  @Get("products/:productId/reserved")
  @RequiresPermission("sales.order.view")
  async reservado(
    @Ctx() ctx: RequestContext,
    @Param("productId", ParseUUIDPipe) productId: string,
  ) {
    return { productId, reserved: await this.vendas.reservado(this.ator(ctx), productId) };
  }

  /**
   * Desconto e dinheiro que sai do resultado.
   *
   * Conferido aqui, e nao so no menu: quem vende pede o desconto, e quem
   * responde pelo resultado aprova. Sem esta conferencia, a rota aceitaria de
   * qualquer um que possa criar pedido.
   */
  private exigirPermissaoDeDesconto(
    ctx: RequestContext,
    corpo: { discount?: string | null; items: readonly { discount?: string | null }[] },
  ): void {
    const temDesconto =
      Number.parseFloat(corpo.discount ?? "0") > 0 ||
      corpo.items.some((i) => Number.parseFloat(i.discount ?? "0") > 0);
    if (temDesconto && !ctx.pode("sales.discount.grant")) {
      throw new ForbiddenException("Você não tem permissão para conceder desconto.");
    }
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
