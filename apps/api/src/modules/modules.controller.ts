import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from "@nestjs/common";
import { ModuleActivationError } from "@nexora/core";
import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { Ctx, type RequestContext } from "../context/request-context";
import { RequiresPermission } from "../auth/permissions.decorator";
import { ModulesService } from "./modules.service";
import { LicenseService } from "../licensing/license.service";

const deactivateSchema = z.object({ reason: z.string().max(500).optional() });
type DeactivateInput = z.infer<typeof deactivateSchema>;

@Controller("modules")
export class ModulesController {
  constructor(
    private readonly modules: ModulesService,
    private readonly license: LicenseService,
  ) {}

  /**
   * Estado de cada modulo instalado, na visao desta empresa.
   *
   * `licensed` vem junto porque sem ele a tela nao consegue explicar por que um
   * modulo nao liga: o botao existiria, a chamada falharia com 4xx, e o
   * administrador ficaria sabendo por uma mensagem de erro o que deveria estar
   * escrito ao lado do modulo. Quem cruza as duas informacoes e esta camada -
   * o ciclo de vida do modulo nao conhece licenciamento, e nao deve conhecer.
   */
  @Get()
  @RequiresPermission("core.settings.view")
  async list(@Ctx() ctx: RequestContext) {
    const contratados = this.license.capabilities().licensedModules;
    const estados = await this.modules.statusFor(ctx.companyId);
    return estados.map((m) => ({
      ...m,
      // Modulo nao licenciavel e o proprio sistema: nao entra em licenca
      // nenhuma, e nao faz sentido dizer que esta "fora" dela.
      licensed: !m.licensable || contratados.has(m.moduleId),
    }));
  }

  /**
   * O menu deste usuario.
   *
   * Filtrado por modulo ativo E por permissao. E o que a interface consome para
   * montar a navegacao - e nada aqui e protecao: cada rota tem o proprio guard.
   */
  @Get("navigation")
  navigation(@Ctx() ctx: RequestContext) {
    return this.modules.navigationFor(
      ctx.companyId,
      ctx.role,
      this.license.capabilities().licensedModules,
    );
  }

  @Post(":moduleId/activate")
  @RequiresPermission("core.settings.manage")
  @HttpCode(HttpStatus.NO_CONTENT)
  async activate(@Param("moduleId") moduleId: string, @Ctx() ctx: RequestContext): Promise<void> {
    await this.guarded(() => this.modules.activate(ctx.companyId, ctx.userId, moduleId));
  }

  @Post(":moduleId/deactivate")
  @RequiresPermission("core.settings.manage")
  @HttpCode(HttpStatus.NO_CONTENT)
  async deactivate(
    @Param("moduleId") moduleId: string,
    @Body(new ZodValidationPipe(deactivateSchema)) body: DeactivateInput,
    @Ctx() ctx: RequestContext,
  ): Promise<void> {
    await this.guarded(() =>
      this.modules.deactivate(ctx.companyId, ctx.userId, moduleId, body.reason),
    );
  }

  /**
   * Uma dependencia faltando e erro do PEDIDO, nao do servidor: o administrador
   * pediu algo que nao pode ser feito ainda, e a mensagem diz o que falta.
   */
  private async guarded(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      if (error instanceof ModuleActivationError) throw new BadRequestException(error.message);
      throw error;
    }
  }
}
