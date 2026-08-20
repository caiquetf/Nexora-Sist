import { Body, Controller, Get, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { Ctx, type RequestContext } from "../context/request-context";
import { RequiresPermission } from "../auth/permissions.decorator";
import { LicenseExempt } from "./license.decorators";
import { LicenseService } from "./license.service";

const applySchema = z.object({
  /** Envelope `<payload>.<assinatura>`, como o cliente recebeu. */
  license: z.string().min(1).max(64_000),
});
type ApplyInput = z.infer<typeof applySchema>;

@Controller("license")
export class LicenseController {
  constructor(private readonly license: LicenseService) {}

  /**
   * Estado da licenca desta instalacao.
   *
   * Leitura, e portanto disponivel em qualquer estado - inclusive sem licenca,
   * que e exatamente quando o administrador mais precisa dela.
   */
  @Get()
  @RequiresPermission("core.license.manage")
  status(): unknown {
    return this.license.snapshot();
  }

  /**
   * Aplica uma licenca nova.
   *
   * Isenta do gate de estado, e a isencao e o ponto: uma instalacao em somente
   * leitura por licenca vencida precisa poder aplicar a licenca que a tira desse
   * estado. Sem isto, renovar exigiria acesso ao servidor, e a recuperacao de uma
   * pendencia comercial viraria chamado tecnico.
   */
  @Post("apply")
  @RequiresPermission("core.license.manage")
  @LicenseExempt("aplicar licença é o caminho de saída de qualquer estado de licença")
  @HttpCode(HttpStatus.OK)
  async apply(
    @Body(new ZodValidationPipe(applySchema)) body: ApplyInput,
    @Ctx() ctx: RequestContext,
  ): Promise<unknown> {
    const resultado = await this.license.apply(body.license, ctx.userId);
    if (!resultado.ok) {
      throw new BadRequestException(
        `Licença recusada (${resultado.reason})` +
          (resultado.detail ? `: ${resultado.detail}` : "."),
      );
    }
    return this.license.snapshot();
  }
}
