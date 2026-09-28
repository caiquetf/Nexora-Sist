import {
  apenasLeitura,
  LICENSE_CAPABILITY,
  LICENSE_EXEMPT,
  type RequiredCapability,
} from "@nexora/api-kit";
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiErrorCode } from "@nexora/contracts";
import type { Request } from "express";
import { LicenseService } from "./license.service";

/**
 * Gate do ESTADO da licenca (LICENSING.md 6).
 *
 * Roda DEPOIS do AuthGuard, e a ordem importa: quem nao esta autenticado recebe
 * 401 por isso, e nao uma resposta sobre licenca - o estado da licenca de uma
 * instalacao nao e informacao publica.
 *
 * A regra que este guard existe para tornar impossivel de quebrar por descuido:
 *
 *   LEITURA NUNCA E VERIFICADA.
 *
 * Nao ha ramo neste arquivo que negue um GET. Nenhum estado de licenca -
 * vencida, revogada, invalida, ausente - pode impedir o cliente de ler, exportar
 * ou migrar os proprios dados (LICENSING.md 2). Se uma mudanca futura precisar de
 * um ramo assim, a mudanca esta errada.
 *
 * Falha FECHADA para escrita: toda rota que muda estado exige direito de escrita,
 * a menos que carregue `@LicenseExempt(motivo)`. Rota nova nasce protegida.
 */
@Injectable()
export class LicenseStateGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly license: LicenseService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();

    const isento = this.reflector.getAllAndOverride<string>(LICENSE_EXEMPT, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isento) return true;

    const capacidades = this.license.capabilities();

    // A CONFERENCIA DE METODO VEM PRIMEIRO, e a ordem e o assunto.
    //
    // Com a capacidade testada antes, este guard - cuja unica razao de existir
    // e tornar impossivel negar leitura - era capaz de negar um `GET`. As
    // capacidades existentes sao `canConfigure` e `advancedReports`, e
    // "relatorio avancado" e, por natureza, um `GET`: bastava alguem marcar
    // `@RequiresLicense("advancedReports")` num relatorio, exatamente como o
    // decorador documenta, para uma assinatura em `restricted` responder 403 a
    // uma leitura.
    //
    // Nenhuma rota fazia isso ainda. O defeito era o codigo contradizer o
    // comentario logo acima dele, esperando a primeira pessoa que confiasse no
    // comentario.
    if (apenasLeitura(request.method)) return true;

    // Capacidade especifica antes da escrita comum: uma rota de configuracao e
    // negada em RESTRITO, estado em que a escrita comum continua liberada.
    const exigida = this.reflector.getAllAndOverride<RequiredCapability>(LICENSE_CAPABILITY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (exigida && !capacidades[exigida]) {
      throw new ForbiddenException({
        code: ApiErrorCode.LICENSE_STATE,
        message: capacidades.warning?.message ?? "A licença não permite esta operação.",
        details: [],
      });
    }

    if (!capacidades.canWrite) {
      throw new ForbiddenException({
        code: ApiErrorCode.LICENSE_STATE,
        message: capacidades.warning?.message ?? "A licença não permite escrita.",
        details: [],
      });
    }

    return true;
  }
}
