import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { ApiErrorCode, type ApiError } from "@nexora/contracts";
import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";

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
    const request = ctx.getRequest<Request>();
    const traceId = randomUUID();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body: ApiError = {
        code: codeForStatus(status),
        message: exception.message,
        details: [],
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
