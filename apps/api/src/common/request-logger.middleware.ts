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
 * Formato aceito para um identificador vindo de fora: hexadecimal, ULID, UUID e
 * o que a maioria das ferramentas de tracing gera cabem aqui.
 */
const TRACE_ID_FORMAT = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Um identificador vindo do cliente e ENTRADA, e passa por validacao como
 * qualquer outra.
 *
 * O valor era aceito como veio e ia para dois lugares perigosos: um cabecalho de
 * resposta e a linha de log de toda requisicao. Cada um cobra o seu:
 *
 *   - `setHeader` LANCA diante de CR ou LF no valor (ERR_INVALID_CHAR). Um unico
 *     `\r\n` no cabecalho virava 500 - resposta de erro produzida pelo proprio
 *     cliente, de graca.
 *   - sem limite de tamanho, um cabecalho de kilobytes entra em cada linha do
 *     log da instalacao; repetido, enche o disco do servidor do cliente.
 *   - com o mesmo identificador em requisicoes diferentes, a correlacao que este
 *     campo existe para dar deixa de valer.
 *
 * Fora do formato, o valor e DESCARTADO e um identificador novo nasce aqui.
 * Recusar a requisicao seria pior: quebraria integracao por um campo que e
 * conveniencia de diagnostico, nao regra de negocio.
 */
export function sanitizeTraceId(raw: string | string[] | undefined): string | null {
  // Cabecalho repetido chega como lista; nenhum dos dois valores e mais
  // confiavel que o outro, entao nenhum e aproveitado.
  if (typeof raw !== "string") return null;
  return TRACE_ID_FORMAT.test(raw) ? raw : null;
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
    // o Nginx em vez de comecar de novo aqui - desde que ele passe pela
    // validacao de `sanitizeTraceId`.
    const traceId = sanitizeTraceId(request.headers[TRACE_HEADER]) ?? randomUUID();
    request[TRACE_KEY] = traceId;
    response.setHeader(TRACE_HEADER, traceId);

    const startedAt = process.hrtime.bigint();

    response.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const line = {
        traceId,
        method: request.method,
        path: caminhoSemConsulta(request.originalUrl),
        status: response.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        ip: request.ip,
      };
      // Nunca registra corpo, cabecalho de autorizacao nem query string: log
      // tecnico e o lugar mais facil de vazar dado por descuido.
      if (response.statusCode >= 500) this.logger.error(JSON.stringify(line));
      else if (response.statusCode >= 400) this.logger.warn(JSON.stringify(line));
      else this.logger.log(JSON.stringify(line));
    });

    next();
  }
}

/**
 * O caminho da requisicao SEM a query string.
 *
 * O comentario do log prometia nao registrar query string, e o campo gravado
 * era `originalUrl` - que a inclui. Por ela passam CPF e CNPJ (`?document=`),
 * nome de cliente na busca (`?q=`) e o que mais um integrador decidir mandar:
 * dado pessoal num arquivo que o cliente anexa ao chamado e que ninguem trata
 * como dado pessoal (CLAUDE.md, defeito 5).
 */
export function caminhoSemConsulta(url: string): string {
  const fim = url.search(/[?#]/);
  return fim === -1 ? url : url.slice(0, fim);
}
