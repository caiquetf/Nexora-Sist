import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
import { EmissaoService, type Ator } from "../application/emissao.service.js";
import { RegrasTributariasService } from "../application/regras.service.js";
import { SeriesService } from "../application/series.service.js";
import {
  atualizarSerieSchema,
  cancelamentoSchema,
  criarSerieSchema,
  listarDocumentosSchema,
  rascunhoDeVendaSchema,
  regraTributariaSchema,
  type AtualizarSerieInput,
  type CancelamentoInput,
  type CriarSerieInput,
  type ListarDocumentosQuery,
  type RascunhoDeVendaInput,
  type RegraTributariaInput,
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
    private readonly seriesFiscais: SeriesService,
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

  // -------------------------------------------------------------------------
  // Configuracao: series e regras tributarias
  // -------------------------------------------------------------------------
  //
  // ESTAS ROTAS NASCERAM DE UMA CONFERENCIA que tentou emitir uma nota e nao
  // conseguiu: nao havia serie, e nao havia como criar uma. O modulo tinha tela,
  // permissao e rota de emissao - e configura-lo exigia escrever no banco a mao,
  // que nao e auditavel nem repetivel. A permissao `fiscal.rule.manage`, cujo
  // rotulo e "Configurar regras tributarias", protegia apenas um GET.

  @Post("series")
  @RequiresPermission("fiscal.rule.manage")
  criarSerie(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(criarSerieSchema)) corpo: CriarSerieInput,
    @Req() req: Request,
  ) {
    return this.seriesFiscais.criar(this.ator(ctx, req), corpo);
  }

  /**
   * Muda ambiente, prazo de cancelamento e ligado/desligado - e mais nada.
   *
   * Modelo e numero da serie nao entram: troca-los numa linha que ja emitiu
   * faria os documentos antigos apontarem para uma serie que nao e a deles. E o
   * proximo numero nunca vai entrar - ele mora em `document_sequences`, sem
   * lacuna, e uma rota que o ajustasse seria um botao para abrir buraco na
   * numeracao fiscal.
   */
  @Patch("series/:seriesId")
  @RequiresPermission("fiscal.rule.manage")
  atualizarSerie(
    @Ctx() ctx: RequestContext,
    @Param("seriesId", ParseUUIDPipe) seriesId: string,
    @Body(new ZodValidationPipe(atualizarSerieSchema)) corpo: AtualizarSerieInput,
    @Req() req: Request,
  ) {
    return this.seriesFiscais.atualizar(this.ator(ctx, req), seriesId, corpo);
  }

  @Get("tax-rules")
  @RequiresPermission("fiscal.rule.manage")
  listarRegras(@Ctx() ctx: RequestContext) {
    return this.regras.listar(ctx.companyId);
  }

  @Post("tax-rules")
  @RequiresPermission("fiscal.rule.manage")
  criarRegra(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(regraTributariaSchema)) corpo: RegraTributariaInput,
    @Req() req: Request,
  ) {
    // O REGIME NAO VEM DO CONTEXTO de proposito: ele carrega identidade e
    // permissao, e nao dado cadastral. O servico o busca da empresa.
    return this.regras.criar(this.ator(ctx, req), corpo);
  }

  @Patch("tax-rules/:ruleId")
  @RequiresPermission("fiscal.rule.manage")
  atualizarRegra(
    @Ctx() ctx: RequestContext,
    @Param("ruleId", ParseUUIDPipe) ruleId: string,
    @Body(new ZodValidationPipe(regraTributariaSchema)) corpo: RegraTributariaInput,
    @Req() req: Request,
  ) {
    return this.regras.atualizar(this.ator(ctx, req), ruleId, corpo);
  }

  /**
   * Remove a regra.
   *
   * Remover e seguro aqui, ao contrario de quase tudo neste modulo: o imposto
   * calculado e gravado no DOCUMENTO como fato daquela emissao, e nao lido da
   * regra na hora de imprimir. Apagar a regra de hoje nao mexe na nota de
   * ontem.
   */
  @Delete("tax-rules/:ruleId")
  @HttpCode(204)
  @RequiresPermission("fiscal.rule.manage")
  async removerRegra(
    @Ctx() ctx: RequestContext,
    @Param("ruleId", ParseUUIDPipe) ruleId: string,
    @Req() req: Request,
  ) {
    await this.regras.excluir(this.ator(ctx, req), ruleId);
  }
}
