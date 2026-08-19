import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import { Public } from "../auth/public.decorator";
import { RateLimit } from "../auth/rate-limit.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { bootstrapSchema, type BootstrapInput } from "./bootstrap.dto";
import { BootstrapService } from "./bootstrap.service";
import { LicenseExempt } from "../licensing/license.decorators";

/**
 * Instalacao inicial.
 *
 * Publica por necessidade e nao por descuido: um sistema recem-instalado nao
 * tem ninguem autenticado para criar o primeiro alguem. O que a torna segura e
 * a janela: ela so responde enquanto a tabela de usuarios esta vazia, e se
 * fecha para sempre no instante em que o primeiro usuario existe.
 */
@Controller("bootstrap")
@LicenseExempt("a instalacao inicial acontece antes de existir qualquer licenca")
export class BootstrapController {
  constructor(private readonly bootstrap: BootstrapService) {}

  /** A instalacao ainda precisa ser configurada? A interface usa para decidir a tela inicial. */
  @Get("status")
  @Public()
  @RateLimit(30, 60)
  async status(): Promise<{ pending: boolean }> {
    return { pending: await this.bootstrap.isPending() };
  }

  @Post()
  @Public()
  // Limite apertado: e uma rota publica que escreve. Alem da janela, um teto
  // baixo evita que alguem a use para sondar o estado da instalacao.
  @RateLimit(5, 60)
  @HttpCode(HttpStatus.CREATED)
  async run(
    @Body(new ZodValidationPipe(bootstrapSchema)) body: BootstrapInput,
    @Req() request: Request,
  ) {
    // Verificacao dupla: aqui, para responder 403 sem tocar no banco de escrita,
    // e de novo dentro da transacao, sob trava, que e onde a decisao vale.
    if (!(await this.bootstrap.isPending())) {
      throw new ForbiddenException("Esta instalacao ja foi configurada.");
    }
    return this.bootstrap.run(body, { ipAddress: request.ip });
  }
}
