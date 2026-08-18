import { randomUUID } from "node:crypto";
import { Injectable, Logger, type NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";

/** Cabecalho que devolve o identificador ao cliente, para ele citar no suporte. */
export const TRACE_HEADER = "x-trace-id";

/** Chave sob a qual o identificador viaja na requisicao. */
export const TRACE_KEY = "nexoraTraceId" as const;

export interface RequestWithTrace extends Request {
  [TRACE_KEY]?: string;
}

export function traceIdOf(request: RequestWithTrace): string {
  return request[TRACE_KEY] ?? "sem-trace";
}

/**
 * Log tecnico estruturado, um registro por requisicao (ARCHITECTURE.md 8).
 *
 * Distinto da trilha de auditoria, que e de NEGOCIO, vai para tabela e responde
 * "quem fez o que". Este responde "o que o sistema fez e quanto custou", vive em
 * arquivo e pode ser descartado sem perda contabil.
 *
 * JSON porque log de ERP e lido por ferramenta antes de ser lido por gente: um
 * cliente com problema manda o arquivo, e filtrar por traceId ou por status
 * precisa funcionar sem escrever expressao regular.
 *
 * O traceId nasce aqui e chega ao cliente no cabecalho e no corpo do erro, de
 * modo que a linha que ele cita no chamado seja a mesma que o suporte procura.
 */
@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  private readonly logger = new Logger("HTTP");

  use(request: RequestWithTrace, response: Response, next: NextFunction): void {
    // Respeita um identificador vindo de um proxy, para a correlacao atravessar
    // o Nginx em vez de comecar de novo aqui.
    const traceId = (request.headers[TRACE_HEADER] as string | undefined) ?? randomUUID();
    request[TRACE_KEY] = traceId;
    response.setHeader(TRACE_HEADER, traceId);

    const startedAt = process.hrtime.bigint();

    response.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const line = {
        traceId,
        method: request.method,
        path: request.originalUrl,
        status: response.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        ip: request.ip,
      };
      // Nunca registra corpo, cabecalho de autorizacao nem query string com
      // segredo: log tecnico e o lugar mais facil de vazar dado por descuido.
      if (response.statusCode >= 500) this.logger.error(JSON.stringify(line));
      else if (response.statusCode >= 400) this.logger.warn(JSON.stringify(line));
      else this.logger.log(JSON.stringify(line));
    });

    next();
  }
}
