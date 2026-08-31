import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from "@nestjs/common";
import {
  Ctx,
  RequiresModule,
  RequiresPermission,
  ZodValidationPipe,
  type RequestContext,
} from "@nexora/api-kit";
import type { Request } from "express";
import { EmissaoService, type Ator } from "../application/emissao.service.js";
import { RegrasTributariasService } from "../application/regras.service.js";
import {
  cancelamentoSchema,
  listarDocumentosSchema,
  rascunhoDeVendaSchema,
  type CancelamentoInput,
  type ListarDocumentosQuery,
  type RascunhoDeVendaInput,
} from "./fiscal.dto.js";

/**
 * A borda do modulo fiscal.
 *
 * Quatro permissoes, com pisos diferentes de proposito: ver e piso de `viewer`;
 * emitir e a operacao do dia, piso de `operator`; cancelar desfaz um documento
 * que ja existe perante o fisco, com prazo legal e efeito sobre estoque e
 * faturamento, piso de `manager`; e configurar a regra tributaria muda o imposto
 * de TODA nota daqui para a frente, piso de `admin`. Os pisos ficam no
 * manifesto - aqui so se declara qual chave cada rota exige.
 */
@Controller("fiscal")
@RequiresModule("fiscal")
export class FiscalController {
  constructor(
    private readonly emissao: EmissaoService,
    private readonly regras: RegrasTributariasService,
  ) {}

  private ator(ctx: RequestContext, req: Request): Ator {
    return { companyId: ctx.companyId, userId: ctx.userId, ipAddress: req.ip };
  }

  @Get("documents")
  @RequiresPermission("fiscal.document.view")
  listar(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listarDocumentosSchema)) query: ListarDocumentosQuery,
  ) {
    return this.emissao.listar(ctx.companyId, {
      ...(query.situacao ? { status: query.situacao } : {}),
      limite: query.limite,
    });
  }

  @Get("documents/:documentId")
  @RequiresPermission("fiscal.document.view")
  detalhe(@Ctx() ctx: RequestContext, @Param("documentId", ParseUUIDPipe) documentId: string) {
    return this.emissao.detalhe(ctx.companyId, documentId);
  }

  @Get("series")
  @RequiresPermission("fiscal.document.view")
  series(@Ctx() ctx: RequestContext) {
    return this.emissao.series(ctx.companyId);
  }

  @Post("documents/from-sale")
  @RequiresPermission("fiscal.document.issue")
  rascunho(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(rascunhoDeVendaSchema)) corpo: RascunhoDeVendaInput,
    @Req() req: Request,
  ) {
    return this.emissao.rascunhoDeVenda(this.ator(ctx, req), corpo);
  }

  @Post("documents/:documentId/transmit")
  @RequiresPermission("fiscal.document.issue")
  transmitir(
    @Ctx() ctx: RequestContext,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Req() req: Request,
  ) {
    return this.emissao.transmitir(this.ator(ctx, req), documentId);
  }

  /**
   * A consulta e permissao de EMISSAO, e nao de leitura.
   *
   * Ela nao muda nada na SEFAZ, mas muda o estado do documento aqui - inclusive
   * devolvendo um `transmitido` para `pendente`, que libera transmitir de novo.
   * Quem so consulta a lista nao deveria poder fazer isso.
   */
  @Post("documents/:documentId/query")
  @RequiresPermission("fiscal.document.issue")
  consultar(
    @Ctx() ctx: RequestContext,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Req() req: Request,
  ) {
    return this.emissao.consultar(this.ator(ctx, req), documentId);
  }

  @Post("documents/:documentId/cancel")
  @RequiresPermission("fiscal.document.cancel")
  cancelar(
    @Ctx() ctx: RequestContext,
    @Param("documentId", ParseUUIDPipe) documentId: string,
    @Body(new ZodValidationPipe(cancelamentoSchema)) corpo: CancelamentoInput,
    @Req() req: Request,
  ) {
    return this.emissao.cancelar(this.ator(ctx, req), documentId, corpo.justificativa);
  }

  @Get("tax-rules")
  @RequiresPermission("fiscal.rule.manage")
  listarRegras(@Ctx() ctx: RequestContext) {
    return this.regras.listar(ctx.companyId);
  }
}
