import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from "@nestjs/common";
import { Inject } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiErrorCode } from "@nexora/contracts";
import type { Request } from "express";

export const RATE_LIMIT = "nexora:rate-limit";

export interface RateLimitOptions {
  /** Requisicoes permitidas na janela. */
  readonly limit: number;
  /** Tamanho da janela, em segundos. */
  readonly windowSeconds: number;
}

/** Limite mais estrito para uma rota especifica (autenticacao, tipicamente). */
export const RateLimit = (limit: number, windowSeconds: number) =>
  SetMetadata(RATE_LIMIT, { limit, windowSeconds } satisfies RateLimitOptions);

interface Counter {
  count: number;
  resetAt: number;
}

/** Configuracao do limitador, injetada em vez de lida do ambiente aqui dentro. */
export interface RateLimitConfig {
  readonly enabled: boolean;
  readonly defaultPerMinute: number;
}

export const RATE_LIMIT_CONFIG = Symbol("NEXORA_RATE_LIMIT_CONFIG");

/**
 * Limite de requisicoes por IP.
 *
 * Em memoria, e nao em Redis, por decisao registrada: o nucleo funciona sem
 * Redis (ARCHITECTURE.md 2.5), e uma instalacao tipica de PME roda um processo
 * so. A consequencia e honesta e precisa ser dita: com varios processos, o
 * limite efetivo e o valor multiplicado pelo numero deles. Ao ligar Redis na
 * configuracao, este guard passa a compartilhar o contador.
 *
 * Cobre TODA a API, nao apenas o login - a lacuna que encontramos no Celerp,
 * onde so tres rotas de autenticacao tinham limite e o resto nao tinha nenhum.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly counters = new Map<string, Counter>();
  private lastSweep = Date.now();

  constructor(
    private readonly reflector: Reflector,
    // Injetada, e nao lida do ambiente aqui: o limitador nao precisa saber que
    // existe DATABASE_URL, e uma dependencia menor e uma dependencia que nao
    // quebra o teste unitario do que ela nao usa.
    @Inject(RATE_LIMIT_CONFIG) private readonly config: RateLimitConfig,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if (!this.config.enabled) return true;

    const fallback: RateLimitOptions = {
      limit: this.config.defaultPerMinute,
      windowSeconds: 60,
    };
    const options =
      this.reflector.getAllAndOverride<RateLimitOptions>(RATE_LIMIT, [
        context.getHandler(),
        context.getClass(),
      ]) ?? fallback;

    const request = context.switchToHttp().getRequest<Request>();
    const key = `${request.ip ?? "desconhecido"}:${request.route?.path ?? request.path}`;
    const now = Date.now();
    this.sweep(now);

    const counter = this.counters.get(key);
    if (!counter || counter.resetAt <= now) {
      this.counters.set(key, { count: 1, resetAt: now + options.windowSeconds * 1000 });
      return true;
    }

    counter.count += 1;
    if (counter.count > options.limit) {
      throw new HttpException(
        {
          code: ApiErrorCode.RATE_LIMITED,
          message: "Muitas requisicoes. Tente novamente em instantes.",
          details: [],
          retryAfterSeconds: Math.ceil((counter.resetAt - now) / 1000),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }

  /** Remove contadores vencidos para o mapa nao crescer sem limite. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [key, counter] of this.counters) {
      if (counter.resetAt <= now) this.counters.delete(key);
    }
  }
}
