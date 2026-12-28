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
import { ComprasService, type Ator } from "../application/compras.service.js";
import { EntradaPorNotaService } from "../application/entrada-por-nota.service.js";
import {
  codigosDoFornecedorSchema,
  createOrderSchema,
  entradaPorNotaSchema,
  listOrdersSchema,
  receiptSchema,
  transitionSchema,
  updateOrderSchema,
  type CreateOrderInput,
  type EntradaPorNotaInput,
  type ListOrdersQuery,
  type ReceiptInput,
  type TransitionInput,
  type UpdateOrderInput,
} from "./compras.dto.js";

/**
 * Compras, pela borda HTTP.
 *
 * `@RequiresModule("purchases")` na CLASSE, e nao rota a rota: esquecer o
 * decorador numa rota nova deixaria uma porta aberta que nada acusa - o menu
 * continua escondido, os outros testes continuam verdes, e so a rota esquecida
 * responde a empresa que desligou o modulo.
 */
@Controller("purchases")
@RequiresModule("purchases")
export class ComprasController {
  constructor(
    private readonly compras: ComprasService,
    private readonly notas: EntradaPorNotaService,
  ) {}

  /**
   * A nota do fornecedor, lancada de uma vez: compra, pedido e recebimento numa
   * operacao so. Pede as tres permissoes que os tres passos pedem - a entrada
   * por nota e um atalho para quem ja podia fazer o caminho longo, e nao uma
   * porta para quem nao podia.
   *
   * Mudar o preco de venda ali mesmo e editar o cadastro do produto, e pede a
   * permissao do cadastro.
   */
  @Post("invoice-entries")
  @RequiresPermission("purchases.receipt.create")
  lancarNota(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(entradaPorNotaSchema)) corpo: EntradaPorNotaInput,
    @Req() req: Request,
  ) {
    if (!ctx.pode("purchases.order.create") || !ctx.pode("purchases.order.approve")) {
      throw new ForbiddenException(
        "Lançar nota cria e emite a compra: você precisa das permissões de criar e de emitir pedidos.",
      );
    }
    if (corpo.items.some((i) => i.salePrice) && !ctx.pode("registry.product.manage")) {
      throw new ForbiddenException(
        "Você não tem permissão para mudar o preço de venda dos produtos. Lance a nota sem mudar o preço.",
      );
    }
    return this.notas.lancar(this.ator(ctx, req), corpo);
  }

  /** O produto da loja ja ligado a cada codigo do fornecedor, para ler o XML. */
  @Get("suppliers/:supplierId/codes")
  @RequiresPermission("purchases.order.view")
  async codigosDoFornecedor(
    @Ctx() ctx: RequestContext,
    @Param("supplierId", ParseUUIDPipe) supplierId: string,
    @Query(new ZodValidationPipe(codigosDoFornecedorSchema)) query: { codes: string[] },
  ) {
    return {
      products: await this.notas.produtosDosCodigos(this.ator(ctx), supplierId, query.codes),
    };
  }

  @Get("orders")
  @RequiresPermission("purchases.order.view")
  listar(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listOrdersSchema)) consulta: ListOrdersQuery,
  ) {
    return this.compras.listar(this.ator(ctx), consulta);
  }

  @Get("orders/:orderId")
  @RequiresPermission("purchases.order.view")
  detalhe(@Ctx() ctx: RequestContext, @Param("orderId", ParseUUIDPipe) orderId: string) {
    return this.compras.detalhe(this.ator(ctx), orderId);
  }

  @Post("orders")
  @RequiresPermission("purchases.order.create")
  criar(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createOrderSchema)) corpo: CreateOrderInput,
    @Req() req: Request,
  ) {
    return this.compras.criar(this.ator(ctx, req), corpo);
  }

  /**
   * `PUT`, e nao `PATCH`: o documento e substituido inteiro, itens inclusive.
   *
   * Seguro porque so a cotacao aceita edicao, e uma cotacao nao tem recebimento
   * apontando para os itens dela.
   */
  @Put("orders/:orderId")
  @RequiresPermission("purchases.order.create")
  atualizar(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(updateOrderSchema)) corpo: UpdateOrderInput,
    @Req() req: Request,
  ) {
    return this.compras.atualizar(this.ator(ctx, req), orderId, corpo);
  }

  /**
   * A mudanca de estado, numa rota so.
   *
   * A PERMISSAO e por destino: emitir o pedido compromete dinheiro da empresa
   * com um fornecedor, e cancelar desfaz um compromisso ja assumido. O decorador
   * cobre a rota inteira com a permissao mais BAIXA das duas, e a segunda
   * conferencia usa `ctx.pode()` - que le a mesma matriz do guard.
   */
  @Post("orders/:orderId/transitions")
  @RequiresPermission("purchases.order.approve")
  mudarEstado(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(transitionSchema)) corpo: TransitionInput,
    @Req() req: Request,
  ) {
    if (corpo.to === "cancelled" && !ctx.pode("purchases.order.cancel")) {
      throw new ForbiddenException("Você não tem permissão para cancelar compras.");
    }
    return this.compras.mudarEstado(this.ator(ctx, req), orderId, corpo.to, corpo.reason);
  }

  /**
   * A remessa que chegou.
   *
   * Rota propria, e nao uma transicao: receber nao e mudar o estado do pedido -
   * e registrar um fato novo, com data, nota e custo proprios, do qual o estado
   * do pedido e consequencia.
   */
  @Post("orders/:orderId/receipts")
  @RequiresPermission("purchases.receipt.create")
  receber(
    @Ctx() ctx: RequestContext,
    @Param("orderId", ParseUUIDPipe) orderId: string,
    @Body(new ZodValidationPipe(receiptSchema)) corpo: ReceiptInput,
    @Req() req: Request,
  ) {
    return this.compras.receber(this.ator(ctx, req), orderId, corpo);
  }

  /**
   * Retoma a entrada no estoque de um recebimento que ficou pendente.
   *
   * Existe porque a entrada acontece FORA da transacao que grava o recebimento:
   * se ela for recusada - deposito desativado no meio do caminho, rede -, o
   * recebimento fica registrado sem estoque. Sem esta rota, o conserto so
   * existiria no banco.
   */
  @Post("receipts/:receiptId/apply")
  @RequiresPermission("purchases.receipt.create")
  async aplicar(
    @Ctx() ctx: RequestContext,
    @Param("receiptId", ParseUUIDPipe) receiptId: string,
    @Req() req: Request,
  ) {
    await this.compras.aplicarNoEstoque(this.ator(ctx, req), receiptId);
    return { receiptId, applied: true };
  }

  @Get("receipts/pending")
  @RequiresPermission("purchases.order.view")
  pendentes(@Ctx() ctx: RequestContext) {
    return this.compras.recebimentosPendentes(this.ator(ctx));
  }

  /** O que esta a caminho, para quem precisa decidir se pede de novo. */
  @Get("products/:productId/incoming")
  @RequiresPermission("purchases.order.view")
  async aCaminho(@Ctx() ctx: RequestContext, @Param("productId", ParseUUIDPipe) productId: string) {
    return { productId, incoming: await this.compras.aCaminho(this.ator(ctx), productId) };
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
