import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { ApiErrorCode, type ApiError } from "@nexora/contracts";
import type { Response } from "express";
import { traceIdOf, type RequestWithTrace } from "./request-logger.middleware";

/**
 * Envelope de erro unico da API (ARCHITECTURE.md 6.1).
 *
 * Erro nao previsto vira 500 generico com um traceId. A mensagem real fica no
 * log do servidor: devolver stack trace ao cliente entrega estrutura interna a
 * quem estiver sondando a API (SECURITY.md 4).
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithTrace>();
    // O mesmo identificador da linha de log da requisicao: o codigo que o
    // usuario cita no chamado e o que o suporte procura no arquivo.
    const traceId = traceIdOf(request);

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      // Quem lanca pode ter montado o envelope inteiro - e o caso do
      // ZodValidationPipe, que nomeia cada campo invalido. Reconstruir o corpo
      // aqui descartava esses detalhes, e o formulario ficava sem saber qual
      // campo destacar; sobrava um erro solto no topo da tela.
      const thrown = exception.getResponse();
      const carried =
        typeof thrown === "object" && thrown !== null ? (thrown as Partial<ApiError>) : {};

      const body: ApiError = {
        code: carried.code ?? codeForStatus(status),
        // O NestJS entrega `message` como array em alguns casos, e o contrato
        // declara string. Deixar passar quebraria o cliente que valida a
        // resposta com o schema compartilhado - no pior momento possivel, que
        // e quando ele ja esta tentando exibir um erro.
        message: normalizeMessage(carried.message) ?? exception.message,
        details: Array.isArray(carried.details) ? carried.details : [],
        traceId,
      };
      response.status(status).json(body);
      return;
    }

    this.logger.error(
      JSON.stringify({ traceId, method: request.method, path: request.url }),
      exception instanceof Error ? exception.stack : String(exception),
    );
    const body: ApiError = {
      code: ApiErrorCode.INTERNAL,
      message: "Erro interno. Informe o codigo de rastreio ao suporte.",
      details: [],
      traceId,
    };
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(body);
  }
}

function normalizeMessage(message: unknown): string | undefined {
  if (typeof message === "string") return message;
  if (Array.isArray(message)) return message.filter((m) => typeof m === "string").join("; ");
  return undefined;
}

function codeForStatus(status: number): string {
  switch (status) {
    case HttpStatus.UNAUTHORIZED:
      return ApiErrorCode.UNAUTHENTICATED;
    case HttpStatus.FORBIDDEN:
      return ApiErrorCode.PERMISSION_DENIED;
    case HttpStatus.NOT_FOUND:
      return ApiErrorCode.NOT_FOUND;
    case HttpStatus.CONFLICT:
      return ApiErrorCode.CONFLICT;
    case HttpStatus.TOO_MANY_REQUESTS:
      return ApiErrorCode.RATE_LIMITED;
    case HttpStatus.UNPROCESSABLE_ENTITY:
    case HttpStatus.BAD_REQUEST:
      return ApiErrorCode.VALIDATION_FAILED;
    default:
      return ApiErrorCode.INTERNAL;
  }
}
