import { SetMetadata } from "@nestjs/common";

export const REQUIRED_PERMISSION = "nexora:permission";

/**
 * Exige uma permissao do catalogo para acessar a rota.
 *
 *   @Get()
 *   @RequiresPermission("core.user.view")
 *   list(@Ctx() ctx: RequestContext) { ... }
 *
 * A verificacao acontece no backend, sempre. Esconder o item no menu e
 * consequencia, nunca a protecao (ARCHITECTURE.md 6.3).
 */
export const RequiresPermission = (key: string) => SetMetadata(REQUIRED_PERMISSION, key);
