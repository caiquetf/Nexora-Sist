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
import { CatalogService } from "../application/catalog.service.js";
import { ImportService } from "../application/import.service.js";
import { ProductsService } from "../application/products.service.js";
import type { Ator } from "../application/partners.service.js";
import {
  previewImportSchema,
  runImportSchema,
  type PreviewImportInput,
  type RunImportInput,
} from "./import.dto.js";
import {
  createCategorySchema,
  createProductSchema,
  createUnitSchema,
  listProductsSchema,
  updateCategorySchema,
  updateProductSchema,
  updateUnitSchema,
  type CreateCategoryInput,
  type CreateProductInput,
  type CreateUnitInput,
  type ListProductsQuery,
  type UpdateCategoryInput,
  type UpdateProductInput,
  type UpdateUnitInput,
} from "./products.dto.js";

/**
 * Produtos, categorias e unidades.
 *
 * `@RequiresModule("registry")` na classe, e nao rota a rota: esquecer o
 * decorador em UMA rota nova deixaria uma porta aberta que nada acusa - o menu
 * continua escondido, o teste de outra rota continua verde, e so a rota
 * esquecida responde a empresa que desligou o modulo.
 */
@Controller("registry")
@RequiresModule("registry")
export class ProductsController {
  constructor(
    private readonly produtos: ProductsService,
    private readonly catalogo: CatalogService,
    private readonly importacao: ImportService,
  ) {}

  // --- Produtos -------------------------------------------------------------

  @Get("products")
  @RequiresPermission("registry.product.view")
  list(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(listProductsSchema)) consulta: ListProductsQuery,
  ) {
    return this.produtos.list(this.ator(ctx), consulta);
  }

  @Get("products/:productId")
  @RequiresPermission("registry.product.view")
  get(@Ctx() ctx: RequestContext, @Param("productId", ParseUUIDPipe) productId: string) {
    return this.produtos.get(this.ator(ctx), productId);
  }

  @Post("products")
  @RequiresPermission("registry.product.manage")
  create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createProductSchema)) corpo: CreateProductInput,
    @Req() req: Request,
  ) {
    return this.produtos.create(this.ator(ctx, req), corpo);
  }

  @Patch("products/:productId")
  @RequiresPermission("registry.product.manage")
  update(
    @Ctx() ctx: RequestContext,
    @Param("productId", ParseUUIDPipe) productId: string,
    @Body(new ZodValidationPipe(updateProductSchema)) corpo: UpdateProductInput,
    @Req() req: Request,
  ) {
    return this.produtos.update(this.ator(ctx, req), productId, corpo);
  }

  @Delete("products/:productId")
  @RequiresPermission("registry.product.manage")
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Ctx() ctx: RequestContext,
    @Param("productId", ParseUUIDPipe) productId: string,
    @Req() req: Request,
  ) {
    await this.produtos.remove(this.ator(ctx, req), productId);
  }

  // --- Categorias -----------------------------------------------------------

  /**
   * A arvore inteira, de uma vez.
   *
   * Ver produto exige ver a arvore: sem ela a tela nao consegue nem nomear a
   * categoria de cada linha. Por isso a leitura pede `product.view`, e nao
   * `category.manage` - quem so consulta o catalogo precisa dela.
   */
  @Get("categories")
  @RequiresPermission("registry.product.view")
  categories(@Ctx() ctx: RequestContext) {
    return this.catalogo.categoryTree(this.ator(ctx));
  }

  @Post("categories")
  @RequiresPermission("registry.category.manage")
  createCategory(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createCategorySchema)) corpo: CreateCategoryInput,
  ) {
    return this.catalogo.createCategory(this.ator(ctx), corpo);
  }

  @Patch("categories/:categoryId")
  @RequiresPermission("registry.category.manage")
  updateCategory(
    @Ctx() ctx: RequestContext,
    @Param("categoryId", ParseUUIDPipe) categoryId: string,
    @Body(new ZodValidationPipe(updateCategorySchema)) corpo: UpdateCategoryInput,
  ) {
    return this.catalogo.updateCategory(this.ator(ctx), categoryId, corpo);
  }

  @Delete("categories/:categoryId")
  @RequiresPermission("registry.category.manage")
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteCategory(
    @Ctx() ctx: RequestContext,
    @Param("categoryId", ParseUUIDPipe) categoryId: string,
  ) {
    await this.catalogo.deleteCategory(this.ator(ctx), categoryId);
  }

  // --- Unidades -------------------------------------------------------------

  @Get("units")
  @RequiresPermission("registry.product.view")
  units(@Ctx() ctx: RequestContext) {
    return this.catalogo.listUnits(this.ator(ctx));
  }

  @Post("units")
  @RequiresPermission("registry.category.manage")
  createUnit(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createUnitSchema)) corpo: CreateUnitInput,
  ) {
    return this.catalogo.createUnit(this.ator(ctx), corpo);
  }

  @Patch("units/:unitId")
  @RequiresPermission("registry.category.manage")
  updateUnit(
    @Ctx() ctx: RequestContext,
    @Param("unitId", ParseUUIDPipe) unitId: string,
    @Body(new ZodValidationPipe(updateUnitSchema)) corpo: UpdateUnitInput,
  ) {
    return this.catalogo.updateUnit(this.ator(ctx), unitId, corpo);
  }

  // --- Importacao -----------------------------------------------------------

  /**
   * O que o arquivo parece ter, sem gravar nada.
   *
   * Pede `import.run` e nao `product.view`: a previa le o arquivo INTEIRO que
   * alguem mandou, e quem so consulta o catalogo nao tem por que poder fazer o
   * servidor processar um arquivo de 20 MB.
   */
  @Post("imports/products/preview")
  @RequiresPermission("registry.import.run")
  @HttpCode(HttpStatus.OK)
  previewImport(@Body(new ZodValidationPipe(previewImportSchema)) corpo: PreviewImportInput) {
    return this.importacao.previa(corpo.content);
  }

  /**
   * Importa, ou ensaia.
   *
   * `dryRun` e o padrao no schema de proposito: quem esquecer o campo faz um
   * ensaio, e nao uma gravacao em massa. O caminho perigoso exige ser escolhido.
   */
  @Post("imports/products")
  @RequiresPermission("registry.import.run")
  @HttpCode(HttpStatus.OK)
  runImport(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(runImportSchema)) corpo: RunImportInput,
    @Req() req: Request,
  ) {
    return this.importacao.importar(
      this.ator(ctx, req),
      corpo.content,
      corpo.mapping,
      corpo.dryRun,
    );
  }

  private ator(ctx: RequestContext, req?: Request): Ator {
    return {
      companyId: ctx.companyId,
      userId: ctx.userId,
      ...(req?.ip ? { ipAddress: req.ip } : {}),
      ...(req?.get("user-agent") ? { userAgent: req.get("user-agent")! } : {}),
    };
  }
}
