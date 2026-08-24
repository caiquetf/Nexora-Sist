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
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { DepositosService } from "../application/depositos.service.js";
import { MovimentosService, type Ator } from "../application/movimentos.service.js";
import { SaldosService } from "../application/saldos.service.js";
import {
  createMoveSchema,
  createWarehouseSchema,
  listBalancesSchema,
  reconcileSchema,
  reverseMoveSchema,
  type CreateMoveInput,
  type CreateWarehouseInput,
  type ListBalancesQuery,
  type ReconcileInput,
  type ReverseMoveInput,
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
    @Body(new ZodValidationPipe(createMoveSchema)) corpo: CreateMoveInput,
    @Req() req: Request,
  ) {
    return this.movimentos.registrar(this.ator(ctx, req), {
      ...corpo,
      kind: corpo.kind === "adjust_out" ? "adjust_out" : "adjust_in",
      origin: "count",
    });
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

  // --- Saldo ----------------------------------------------------------------

  @Get("balances")
  @RequiresPermission("inventory.balance.view")
  async saldo(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listBalancesSchema)) consulta: ListBalancesQuery,
  ) {
    const ator = this.ator(ctx);
    if (consulta.belowMinimum) return this.saldos.abaixoDoMinimo(ator);
    if (consulta.productId) return this.saldos.doProduto(ator, consulta.productId);
    // Sem filtro nenhum a resposta seria o estoque inteiro numa unica pagina.
    // Pedir um dos dois e mais honesto do que devolver um recorte arbitrario.
    return this.saldos.abaixoDoMinimo(ator);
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
