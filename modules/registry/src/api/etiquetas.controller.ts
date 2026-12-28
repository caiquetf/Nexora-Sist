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
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { EtiquetasService } from "../application/etiquetas.service.js";
import {
  alterarItemDaFilaSchema,
  incluirNaFilaSchema,
  limparFilaSchema,
  type AlterarItemDaFilaInput,
  type IncluirNaFilaInput,
  type LimparFilaInput,
} from "./etiquetas.dto.js";

/**
 * A fila de etiquetas.
 *
 * Com `product.manage`, a mesma de quem imprime: a etiqueta e o preco na
 * prateleira, e quem nao muda preco tambem nao decide o preco que vai colado
 * no produto. Toda rota responde a fila inteira, ja atualizada, para a tela
 * nunca mostrar uma fila que o banco nao tem.
 */
@Controller("registry/label-queue")
@RequiresModule("registry")
export class EtiquetasController {
  constructor(private readonly etiquetas: EtiquetasService) {}

  @Get()
  @RequiresPermission("registry.product.manage")
  list(@Ctx() ctx: RequestContext) {
    return this.etiquetas.listar(ator(ctx));
  }

  @Post()
  @RequiresPermission("registry.product.manage")
  add(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(incluirNaFilaSchema)) corpo: IncluirNaFilaInput,
  ) {
    return this.etiquetas.incluir(ator(ctx), corpo);
  }

  @Patch(":itemId")
  @RequiresPermission("registry.product.manage")
  update(
    @Ctx() ctx: RequestContext,
    @Param("itemId", ParseUUIDPipe) itemId: string,
    @Body(new ZodValidationPipe(alterarItemDaFilaSchema)) corpo: AlterarItemDaFilaInput,
  ) {
    return this.etiquetas.alterar(ator(ctx), itemId, corpo);
  }

  @Delete(":itemId")
  @RequiresPermission("registry.product.manage")
  remove(@Ctx() ctx: RequestContext, @Param("itemId", ParseUUIDPipe) itemId: string) {
    return this.etiquetas.remover(ator(ctx), itemId);
  }

  @Delete()
  @RequiresPermission("registry.product.manage")
  clear(
    @Ctx() ctx: RequestContext,
    @Query(new ZodValidationPipe(limparFilaSchema)) filtro: LimparFilaInput,
  ) {
    return this.etiquetas.limpar(ator(ctx), filtro);
  }
}

function ator(ctx: RequestContext) {
  return { companyId: ctx.companyId, userId: ctx.userId };
}
