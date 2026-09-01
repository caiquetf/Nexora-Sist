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
import {
  Ctx,
  RequiresModule,
  RequiresPermission,
  ZodValidationPipe,
  type RequestContext,
} from "@nexora/api-kit";
import type { Request } from "express";
import { AnunciosService } from "../application/anuncios.service.js";
import { PedidosService, type Ator } from "../application/pedidos.service.js";
import {
  aceiteSchema,
  anuncioSchema,
  canalParcialSchema,
  canalSchema,
  cancelamentoSchema,
  listarPedidosSchema,
  pedidoRecebidoSchema,
  recusaSchema,
  type AceiteInput,
  type AnuncioInput,
  type CanalInput,
  type CanalParcialInput,
  type CancelamentoInput,
  type ListarPedidosQuery,
  type PedidoRecebidoInput,
  type RecusaInput,
} from "./ecommerce.dto.js";

/**
 * A borda INTERNA da Loja - a que exige identidade, empresa e permissao.
 *
 * A vitrine publica e outro controller, de proposito: as duas tem regras
 * opostas sobre quem pode chamar e sobre o que pode sair na resposta, e
 * mistura-las na mesma classe faria a proxima rota herdar a decisao errada por
 * estar no arquivo errado.
 */
@Controller("loja")
@RequiresModule("ecommerce")
export class EcommerceController {
  constructor(
    private readonly pedidos: PedidosService,
    private readonly anuncios: AnunciosService,
  ) {}

  private ator(ctx: RequestContext, req: Request): Ator {
    return { companyId: ctx.companyId, userId: ctx.userId, ipAddress: req.ip };
  }

  // -------------------------------------------------------------------------
  // Canais
  // -------------------------------------------------------------------------

  @Get("channels")
  @RequiresPermission("ecommerce.channel.view")
  listarCanais(@Ctx() ctx: RequestContext) {
    return this.anuncios.listarCanais(ctx.companyId);
  }

  @Post("channels")
  @RequiresPermission("ecommerce.channel.manage")
  criarCanal(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(canalSchema)) corpo: CanalInput,
    @Req() req: Request,
  ) {
    return this.anuncios.criarCanal(this.ator(ctx, req), corpo);
  }

  @Patch("channels/:channelId")
  @RequiresPermission("ecommerce.channel.manage")
  atualizarCanal(
    @Ctx() ctx: RequestContext,
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Body(new ZodValidationPipe(canalParcialSchema)) corpo: CanalParcialInput,
    @Req() req: Request,
  ) {
    return this.anuncios.atualizarCanal(this.ator(ctx, req), channelId, corpo);
  }

  // -------------------------------------------------------------------------
  // Anuncios
  // -------------------------------------------------------------------------

  @Get("channels/:channelId/publications")
  @RequiresPermission("ecommerce.channel.view")
  listarAnuncios(@Ctx() ctx: RequestContext, @Param("channelId", ParseUUIDPipe) channelId: string) {
    return this.anuncios.listarAnuncios(ctx.companyId, channelId);
  }

  @Post("channels/:channelId/publications")
  @RequiresPermission("ecommerce.publication.manage")
  salvarAnuncio(
    @Ctx() ctx: RequestContext,
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Body(new ZodValidationPipe(anuncioSchema)) corpo: AnuncioInput,
    @Req() req: Request,
  ) {
    return this.anuncios.salvarAnuncio(this.ator(ctx, req), channelId, corpo);
  }

  /** Poe no ar. Ato separado do salvamento: ver o servico. */
  @Post("channels/:channelId/publications/:publicationId/publish")
  @RequiresPermission("ecommerce.publication.manage")
  publicar(
    @Ctx() ctx: RequestContext,
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("publicationId", ParseUUIDPipe) publicationId: string,
    @Req() req: Request,
  ) {
    return this.anuncios.publicar(this.ator(ctx, req), channelId, publicationId);
  }

  /** Tira do ar e PRESERVA a linha: desativar esconde, e nao apaga. */
  @Post("channels/:channelId/publications/:publicationId/hide")
  @RequiresPermission("ecommerce.publication.manage")
  despublicar(
    @Ctx() ctx: RequestContext,
    @Param("channelId", ParseUUIDPipe) channelId: string,
    @Param("publicationId", ParseUUIDPipe) publicationId: string,
    @Req() req: Request,
  ) {
    return this.anuncios.despublicar(this.ator(ctx, req), channelId, publicationId);
  }

  // -------------------------------------------------------------------------
  // Pedidos
  // -------------------------------------------------------------------------

  @Get("orders")
  @RequiresPermission("ecommerce.order.manage")
  listar(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listarPedidosSchema)) query: ListarPedidosQuery,
  ) {
    return this.pedidos.listar(ctx.companyId, {
      ...(query.status ? { status: query.status } : {}),
      ...(query.limite !== undefined ? { limite: query.limite } : {}),
    });
  }

  @Get("orders/:orderId")
  @RequiresPermission("ecommerce.order.manage")
  detalhe(@Ctx() ctx: RequestContext, @Param("orderId", ParseUUIDPipe) orderId: string) {
    return this.pedidos.detalhe(ctx.companyId, orderId);
  }

  /**
   * A entrada do pedido - AUTENTICADA, e nao anonima.
   *
   * Quem chama e o adaptador do canal, com credencial. Um POST anonimo aqui
   * seria um formulario aberto para encher a fila de pedidos falsos - e, pior,
   * para segurar estoque de graca, porque pedido em `recebido` some da vitrine.
   *
   * Idempotente pelo indice unico do banco: reentregar devolve o mesmo pedido.
   */
  @Post("orders")
  @RequiresPermission("ecommerce.order.manage")
  receber(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(pedidoRecebidoSchema)) corpo: PedidoRecebidoInput,
    @Req() req: Request,
  ) {
    return this.pedidos.receber(this.ator(ctx, req), corpo);
  }

  @Post("orders/:orderId/accept")
  @RequiresPermission("ecommerce.order.manage")
  aceitar(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(aceiteSchema)) corpo: AceiteInput,
    @Req() req: Request,
  ) {
    return this.pedidos.aceitar(this.ator(ctx, req), orderId, corpo.customerId);
  }

  @Post("orders/:orderId/refuse")
  @RequiresPermission("ecommerce.order.manage")
  recusar(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(recusaSchema)) corpo: RecusaInput,
    @Req() req: Request,
  ) {
    return this.pedidos.recusar(this.ator(ctx, req), orderId, corpo.motivo, corpo.observacao);
  }

  @Post("orders/:orderId/cancel")
  @RequiresPermission("ecommerce.order.manage")
  cancelar(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(cancelamentoSchema)) corpo: CancelamentoInput,
    @Req() req: Request,
  ) {
    return this.pedidos.cancelar(this.ator(ctx, req), orderId, corpo.observacao);
  }
}
