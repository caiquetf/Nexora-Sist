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
import { ContagemService } from "../application/contagem.service.js";
import { DepositosService } from "../application/depositos.service.js";
import { MovimentosService, type Ator } from "../application/movimentos.service.js";
import { QuebrasService } from "../application/quebras.service.js";
import { SaldosService } from "../application/saldos.service.js";
import {
  adjustmentSchema,
  countItemSchema,
  createMoveSchema,
  createWarehouseSchema,
  listBalancesSchema,
  listCountsSchema,
  listLossesSchema,
  lossSchema,
  openCountSchema,
  reconcileSchema,
  reverseMoveSchema,
  setLimitsSchema,
  transferSchema,
  updateWarehouseSchema,
  type AdjustmentInput,
  type CountItemInput,
  type CreateMoveInput,
  type CreateWarehouseInput,
  type ListBalancesQuery,
  type ListCountsQuery,
  type ListLossesQuery,
  type LossInput,
  type OpenCountInput,
  type ReconcileInput,
  type ReverseMoveInput,
  type SetLimitsInput,
  type TransferInput,
  type UpdateWarehouseInput,
} from "./estoque.dto.js";

/**
 * Estoque, pela borda HTTP.
 *
 * `@RequiresModule("inventory")` na CLASSE, e nao rota a rota: esquecer o
 * decorador em uma rota nova deixaria uma porta aberta que nada acusa - o menu
 * continua escondido, os outros testes continuam verdes, e so a rota esquecida
 * responde a empresa que desligou o modulo.
 */
@Controller("inventory")
@RequiresModule("inventory")
export class EstoqueController {
  constructor(
    private readonly depositos: DepositosService,
    private readonly movimentos: MovimentosService,
    private readonly saldos: SaldosService,
    private readonly contagem: ContagemService,
    private readonly quebras: QuebrasService,
  ) {}

  // --- Depositos ------------------------------------------------------------

  @Get("warehouses")
  @RequiresPermission("inventory.balance.view")
  listarDepositos(@Ctx() ctx: RequestContext) {
    return this.depositos.listar(this.ator(ctx));
  }

  @Post("warehouses")
  @RequiresPermission("inventory.warehouse.manage")
  criarDeposito(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createWarehouseSchema)) corpo: CreateWarehouseInput,
    @Req() req: Request,
  ) {
    return this.depositos.criar(this.ator(ctx, req), corpo);
  }

  @Patch("warehouses/:warehouseId")
  @RequiresPermission("inventory.warehouse.manage")
  atualizarDeposito(
    @Ctx() ctx: RequestContext,
    @Param("warehouseId", ParseUUIDPipe) warehouseId: string,
    @Body(new ZodValidationPipe(updateWarehouseSchema)) corpo: UpdateWarehouseInput,
    @Req() req: Request,
  ) {
    return this.depositos.atualizar(this.ator(ctx, req), warehouseId, corpo);
  }

  /**
   * Desativa. NAO apaga.
   *
   * O saldo continua, o historico continua, e a consulta continua respondendo -
   * o que muda e que ele deixa de receber movimento novo. Apagar um deposito
   * com saldo seria perder a contrapartida de movimentos que existem no livro,
   * e o livro nao pode ser apagado.
   */
  @Delete("warehouses/:warehouseId")
  @RequiresPermission("inventory.warehouse.manage")
  @HttpCode(HttpStatus.NO_CONTENT)
  async desativarDeposito(
    @Ctx() ctx: RequestContext,
    @Param("warehouseId", ParseUUIDPipe) warehouseId: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.depositos.desativar(this.ator(ctx, req), warehouseId);
  }

  // --- Movimentos -----------------------------------------------------------

  @Post("moves")
  @RequiresPermission("inventory.move.create")
  lancar(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createMoveSchema)) corpo: CreateMoveInput,
    @Req() req: Request,
  ) {
    return this.movimentos.registrar(this.ator(ctx, req), corpo);
  }

  /**
   * Ajuste tem rota e permissao PROPRIAS.
   *
   * E o movimento que muda o saldo sem documento por tras: e por ele que uma
   * diferenca some. Separado de `POST /moves` para que a concessao possa ser
   * dada a quem lanca entrada e saida sem ser dada a quem ajusta.
   */
  @Post("adjustments")
  @RequiresPermission("inventory.move.adjust")
  ajustar(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(adjustmentSchema)) corpo: AdjustmentInput,
    @Req() req: Request,
  ) {
    // O tipo ja vem restrito a `adjust_in` ou `adjust_out` pelo schema. O
    // remapeamento que estava aqui - "o que nao for `adjust_out` vira
    // `adjust_in`" - transformava um `kind: "out"` em ENTRADA de estoque.
    return this.movimentos.registrar(this.ator(ctx, req), { ...corpo, origin: "count" });
  }

  /**
   * Quebra e avaria.
   *
   * A mesma permissao do ajuste, e de proposito: as duas baixam estoque sem
   * documento por tras, e a quebra inventada e o jeito mais simples de
   * esconder mercadoria que saiu pela porta. O piso em gerencia vale aqui
   * pelo mesmo motivo que vale la.
   */
  @Post("losses")
  @RequiresPermission("inventory.move.adjust")
  registrarQuebra(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(lossSchema)) corpo: LossInput,
    @Req() req: Request,
  ) {
    return this.quebras.registrar(this.ator(ctx, req), corpo);
  }

  /** O relatorio de quebras do periodo, com o custo de cada uma no dia. */
  @Get("losses")
  @RequiresPermission("inventory.balance.view")
  relatorioDeQuebras(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listLossesSchema)) consulta: ListLossesQuery,
  ) {
    return this.quebras.relatorio(this.ator(ctx), consulta);
  }

  /**
   * Transferencia: DUAS pernas, numa transacao so.
   *
   * Rota propria, e nao dois `POST /moves` seguidos: dois pedidos separados
   * podem ter o segundo falhando, e a mercadoria sairia de um deposito sem
   * entrar no outro - desaparecendo do sistema enquanto esta num caminhao.
   */
  @Post("transfers")
  @RequiresPermission("inventory.move.create")
  transferir(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(transferSchema)) corpo: TransferInput,
    @Req() req: Request,
  ) {
    return this.movimentos.transferir(this.ator(ctx, req), corpo);
  }

  @Post("moves/:moveId/reverse")
  @RequiresPermission("inventory.move.reverse")
  estornar(
    @Ctx() ctx: RequestContext,
    @Param("moveId", ParseUUIDPipe) moveId: string,
    @Body(new ZodValidationPipe(reverseMoveSchema)) corpo: ReverseMoveInput,
    @Req() req: Request,
  ) {
    return this.movimentos.estornar(this.ator(ctx, req), moveId, corpo.reason ?? undefined);
  }

  @Get("products/:productId/history")
  @RequiresPermission("inventory.balance.view")
  historico(@Ctx() ctx: RequestContext, @Param("productId", ParseUUIDPipe) productId: string) {
    return this.movimentos.historico(this.ator(ctx), productId);
  }

  // --- Inventario -----------------------------------------------------------

  @Get("counts")
  @RequiresPermission("inventory.balance.view")
  listarContagens(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listCountsSchema)) consulta: ListCountsQuery,
  ) {
    return this.contagem.listar(this.ator(ctx), consulta.warehouseId);
  }

  @Get("counts/:countId")
  @RequiresPermission("inventory.balance.view")
  contagemDetalhe(@Ctx() ctx: RequestContext, @Param("countId", ParseUUIDPipe) countId: string) {
    return this.contagem.detalhe(this.ator(ctx), countId);
  }

  @Post("counts")
  @RequiresPermission("inventory.move.adjust")
  abrirContagem(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(openCountSchema)) corpo: OpenCountInput,
    @Req() req: Request,
  ) {
    return this.contagem.abrir(this.ator(ctx, req), corpo.warehouseId, corpo.notes);
  }

  @Post("counts/:countId/items")
  @RequiresPermission("inventory.move.adjust")
  anotar(
    @Ctx() ctx: RequestContext,
    @Param("countId", ParseUUIDPipe) countId: string,
    @Body(new ZodValidationPipe(countItemSchema)) corpo: CountItemInput,
    @Req() req: Request,
  ) {
    return this.contagem.anotar(
      this.ator(ctx, req),
      countId,
      corpo.productId,
      corpo.countedQuantity,
      corpo.notes,
    );
  }

  /** Fechar GERA os ajustes: um movimento por divergencia, e o saldo e consequencia. */
  @Post("counts/:countId/close")
  @RequiresPermission("inventory.move.adjust")
  fecharContagem(
    @Ctx() ctx: RequestContext,
    @Param("countId", ParseUUIDPipe) countId: string,
    @Req() req: Request,
  ) {
    return this.contagem.fechar(this.ator(ctx, req), countId);
  }

  @Post("counts/:countId/cancel")
  @RequiresPermission("inventory.move.adjust")
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancelarContagem(
    @Ctx() ctx: RequestContext,
    @Param("countId", ParseUUIDPipe) countId: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.contagem.cancelar(this.ator(ctx, req), countId);
  }

  // --- Saldo ----------------------------------------------------------------

  @Get("balances")
  @RequiresPermission("inventory.balance.view")
  async saldo(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listBalancesSchema)) consulta: ListBalancesQuery,
  ) {
    const ator = this.ator(ctx);
    const pagina = { page: consulta.page, pageSize: consulta.pageSize };
    if (consulta.belowMinimum) return this.saldos.abaixoDoMinimo(ator, pagina);
    if (consulta.productId) return this.saldos.doProduto(ator, consulta.productId, pagina);
    if (consulta.warehouseId) return this.saldos.doDeposito(ator, consulta.warehouseId, pagina);
    // Sem filtro nenhum, a resposta seria o estoque inteiro numa pagina so - e
    // numa instalacao com varios depositos isso e uma consulta que ninguem
    // pediu. O alerta e o recorte util por padrao: e a pergunta que a tela de
    // estoque faz primeiro.
    return this.saldos.abaixoDoMinimo(ator, pagina);
  }

  /** Minimo e maximo do produto neste deposito: e o que liga o alerta. */
  @Post("limits")
  @RequiresPermission("inventory.warehouse.manage")
  @HttpCode(HttpStatus.NO_CONTENT)
  async definirLimites(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(setLimitsSchema)) corpo: SetLimitsInput,
  ): Promise<void> {
    await this.saldos.definirLimites(this.ator(ctx), corpo.warehouseId, corpo.productId, {
      // O `??` que estava aqui apagava a diferenca entre "nao mandou" e
      // "mandou vazio" antes mesmo de o servico ver o corpo.
      ...(corpo.minimum !== undefined ? { minimo: corpo.minimum } : {}),
      ...(corpo.maximum !== undefined ? { maximo: corpo.maximum } : {}),
    });
  }

  /**
   * A rotina de reconciliacao - o `doctor` do estoque.
   *
   * Compara o saldo materializado com a SOMA DO LIVRO. O saldo e mantido por
   * gatilho e nao deveria divergir nunca; a rotina existe porque banco
   * restaurado de backup parcial e carga feita fora da aplicacao sao coisas que
   * acontecem em instalacao de cliente. Ter a resposta pronta - e ela dizer
   * "nenhuma divergencia" - e o que permite descartar o estoque como suspeito
   * em cinco minutos.
   */
  @Post("reconcile")
  @RequiresPermission("inventory.reconcile.run")
  reconciliar(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(reconcileSchema)) corpo: ReconcileInput,
  ) {
    return this.saldos.reconciliar(this.ator(ctx), corpo.fix);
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
