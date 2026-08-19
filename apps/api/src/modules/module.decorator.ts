import { SetMetadata } from "@nestjs/common";

export const REQUIRED_MODULE = "nexora:module";

/**
 * Exige que o modulo esteja ativo para a empresa da requisicao.
 *
 *   @Get()
 *   @RequiresModule("sales")
 *   @RequiresPermission("sales.order.view")
 *   list(@Ctx() ctx: RequestContext) { ... }
 *
 * A verificacao acontece no BACKEND (briefing 8): esconder o item no menu e
 * consequencia, nunca a protecao. Um cliente que nao contratou vendas nao
 * acessa vendas manipulando a URL, o JavaScript ou uma chamada HTTP direta.
 */
export const RequiresModule = (moduleId: string) => SetMetadata(REQUIRED_MODULE, moduleId);
