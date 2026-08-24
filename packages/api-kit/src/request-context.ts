import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Role, TenantScope } from "@nexora/core";
import type { Request } from "express";

/**
 * Quem esta fazendo a requisicao, por qual empresa e a partir de qual filial.
 *
 * Montado uma vez pelo AuthGuard e carregado no objeto da requisicao. Todo
 * repositorio recebe o escopo daqui, nunca de um parametro que o cliente possa
 * escolher - `companyId` vindo do corpo ou da query seria exatamente a porta
 * que o isolamento multiempresa existe para fechar.
 */
export interface RequestContext extends TenantScope {
  readonly userId: string;
  readonly companyId: string;
  readonly branchId?: string;
  readonly role: Role;
  readonly email: string;
  readonly ipAddress?: string;
  readonly userAgent?: string;
  /**
   * A pessoa tem ESTA permissao, nesta empresa?
   *
   * O decorador `@RequiresPermission` cobre a regra da ROTA, que e a maioria
   * dos casos. Existe uma minoria que ele nao alcanca: a permissao que depende
   * do CORPO da requisicao - conceder desconto, aprovar pagamento acima de um
   * limite, cancelar um documento ja emitido. Sem isto, cada modulo inventaria
   * a propria conferencia, e a matriz de permissoes da empresa - que pode
   * diferir do padrao do papel - seria ignorada por todas elas.
   *
   * Resolvido pelo mesmo caminho do guard, com a mesma matriz. Numa rota sem
   * `@RequiresModule` nem `@RequiresPermission` o guard nao busca a matriz, e
   * chamar isto LANCA em vez de responder `false`: negar em silencio esconderia
   * a rota mal declarada ate alguem reclamar de acesso negado sem motivo.
   */
  readonly pode: (permission: string) => boolean;
}

/** Chave sob a qual o contexto viaja no objeto da requisicao. */
export const CONTEXT_KEY = "nexoraContext" as const;

export interface RequestWithContext extends Request {
  [CONTEXT_KEY]?: RequestContext;
}

export function setRequestContext(req: RequestWithContext, context: RequestContext): void {
  req[CONTEXT_KEY] = context;
}

export function getRequestContext(req: RequestWithContext): RequestContext | undefined {
  return req[CONTEXT_KEY];
}

/**
 * Injeta o contexto no handler: `create(@Body() dto, @Ctx() ctx: RequestContext)`.
 *
 * Lanca se ausente em vez de devolver `undefined`: uma rota que pede contexto e
 * nao passou pelo AuthGuard e um erro de composicao, e falhar alto na primeira
 * requisicao e melhor do que um `undefined` que vira consulta sem escopo.
 */
export const Ctx = createParamDecorator((_data: unknown, ctx: ExecutionContext): RequestContext => {
  const request = ctx.switchToHttp().getRequest<RequestWithContext>();
  const context = getRequestContext(request);
  if (!context) {
    throw new Error(
      "RequestContext ausente. A rota pede @Ctx() mas não passou pelo AuthGuard - " +
        "verifique se ela não está marcada com @Public().",
    );
  }
  return context;
});
