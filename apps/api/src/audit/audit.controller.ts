import { Controller, Get, Header, Query } from "@nestjs/common";
import { listAuditQuerySchema, type ListAuditQuery } from "@nexora/contracts";
import { RequiresPermission } from "../auth/permissions.decorator";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { Ctx, type RequestContext } from "../context/request-context";
import { LicenseExempt } from "../licensing/license.decorators";
import { AuditService } from "./audit.service";

@Controller("audit")
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequiresPermission("core.audit.view")
  list(
    @Query(new ZodValidationPipe(listAuditQuerySchema)) query: ListAuditQuery,
    @Ctx() ctx: RequestContext,
  ) {
    return this.audit.list(ctx.companyId, query);
  }

  /**
   * A trilha em CSV.
   *
   * Isenta do gate de licenca de propósito, e a isencao e o ponto: exportar
   * funciona em QUALQUER estado (LICENSING.md 6.3 regra 2). Uma instalacao em
   * somente leitura por licenca vencida e justamente aquela em que alguem
   * precisa levar os dados embora - e como e um GET, o gate nem chegaria a
   * barrar; a isencao esta aqui para que continue assim mesmo que alguem
   * transforme esta rota num POST amanha.
   */
  @Get("export")
  @RequiresPermission("core.audit.view")
  @LicenseExempt("exportar funciona em qualquer estado de licença")
  @Header("content-type", "text/csv; charset=utf-8")
  @Header("content-disposition", 'attachment; filename="auditoria.csv"')
  export(
    @Query(new ZodValidationPipe(listAuditQuerySchema)) query: ListAuditQuery,
    @Ctx() ctx: RequestContext,
  ) {
    return this.audit.exportCsv(ctx.companyId, query);
  }
}
