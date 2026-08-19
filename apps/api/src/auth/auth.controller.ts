import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { Ctx, type RequestContext } from "../context/request-context";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { AuthService, type RequestMeta } from "./auth.service";
import { Public } from "./public.decorator";
import { LicenseExempt } from "../licensing/license.decorators";
import { RateLimit } from "./rate-limit.guard";
import { ModulesService } from "../modules/modules.service";
import {
  changePasswordSchema,
  confirmResetSchema,
  loginSchema,
  refreshSchema,
  requestResetSchema,
  type ChangePasswordInput,
  type ConfirmResetInput,
  type LoginInput,
  type RefreshInput,
  type RequestResetInput,
} from "./auth.dto";

function metaOf(request: Request): RequestMeta {
  return {
    ipAddress: request.ip,
    userAgent: request.headers["user-agent"],
  };
}

/**
 * Autenticacao.
 *
 * A classe inteira e isenta do gate de licenca, e a razao esta no LICENSING.md
 * 6.3 regra 3: o administrador SEMPRE consegue entrar. Uma instalacao em somente
 * leitura por licenca vencida e exatamente aquela em que alguem precisa entrar
 * para exportar os dados e aplicar a licenca nova - trancar a porta ali
 * transformaria uma pendencia comercial em perda de acesso.
 *
 * Trocar a propria senha entra na mesma isencao: e requisito de seguranca, nao
 * funcionalidade comercial, e negar a troca de uma senha comprometida por causa
 * de uma fatura seria indefensavel.
 */
@Controller("auth")
@LicenseExempt("o administrador sempre consegue entrar, em qualquer estado de licenca")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly modules: ModulesService,
  ) {}

  /**
   * Login.
   *
   * Limite estrito: 10 tentativas por minuto por IP, alem do bloqueio por conta
   * que o servico aplica. Os dois cobrem ataques diferentes - o limite por IP
   * segura quem varre muitas contas, o bloqueio por conta segura quem insiste
   * em uma so.
   */
  @Post("login")
  @Public()
  @RateLimit(10, 60)
  @HttpCode(HttpStatus.OK)
  login(@Body(new ZodValidationPipe(loginSchema)) body: LoginInput, @Req() request: Request) {
    return this.auth.login(body, metaOf(request));
  }

  @Post("refresh")
  @Public()
  @RateLimit(30, 60)
  @HttpCode(HttpStatus.OK)
  refresh(@Body(new ZodValidationPipe(refreshSchema)) body: RefreshInput, @Req() request: Request) {
    return this.auth.refresh(body.refreshToken, metaOf(request));
  }

  @Post("logout")
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Ctx() ctx: RequestContext, @Req() request: Request): Promise<void> {
    await this.auth.logout(ctx.userId, metaOf(request));
  }

  /** Identidade da sessao atual. Util ao frontend e ao diagnostico de suporte. */
  @Get("me")
  async me(@Ctx() ctx: RequestContext) {
    return {
      userId: ctx.userId,
      email: ctx.email,
      companyId: ctx.companyId,
      branchId: ctx.branchId ?? null,
      role: ctx.role,
      // As filiais que esta pessoa alcanca nesta empresa. A interface usa para
      // montar o seletor; o backend confere o acesso em toda requisicao.
      branches: await this.auth.branchesFor(ctx.userId, ctx.companyId),
      // O que ela pode fazer, na mesma fonte que os guards usam para decidir.
      // Serve para a tela nao oferecer o que a API vai recusar; nao substitui
      // guard nenhum.
      permissions: await this.modules.permissionsFor(ctx.companyId, ctx.role),
    };
  }

  @Get("companies")
  companies(@Ctx() ctx: RequestContext) {
    return this.auth.companiesFor(ctx.userId);
  }

  @Post("password/change")
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordInput,
    @Ctx() ctx: RequestContext,
    @Req() request: Request,
  ): Promise<void> {
    await this.auth.changePassword(ctx.userId, body, metaOf(request));
  }

  /**
   * Pede a recuperacao de senha.
   *
   * Responde SEMPRE a mesma coisa, exista o e-mail ou nao. Confirmar a
   * existencia aqui entregaria a base de usuarios a quem quisesse enumera-la, e
   * a diferenca nao ajuda em nada quem realmente esqueceu a senha
   * (SECURITY.md 4).
   */
  @Post("password/reset-request")
  @Public()
  @RateLimit(5, 60)
  @HttpCode(HttpStatus.ACCEPTED)
  async requestReset(
    @Body(new ZodValidationPipe(requestResetSchema)) body: RequestResetInput,
  ): Promise<{ message: string }> {
    await this.auth.requestPasswordReset(body.email);
    return { message: "Se o e-mail existir, enviaremos as instrucoes de recuperacao." };
  }

  @Post("password/reset-confirm")
  @Public()
  @RateLimit(10, 60)
  @HttpCode(HttpStatus.NO_CONTENT)
  async confirmReset(
    @Body(new ZodValidationPipe(confirmResetSchema)) body: ConfirmResetInput,
  ): Promise<void> {
    await this.auth.confirmPasswordReset(body.token, body.newPassword);
  }
}
