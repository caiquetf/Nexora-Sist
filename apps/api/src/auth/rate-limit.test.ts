import { ExecutionContext, HttpException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMIT, RateLimitGuard, type RateLimitOptions } from "./rate-limit.guard";

function contextFor(ip: string, path = "/api/v1/auth/login"): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ ip, path, route: { path } }) }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}

function guardWith(
  options?: RateLimitOptions,
  config = { enabled: true, defaultPerMinute: 300 },
): RateLimitGuard {
  const reflector = new Reflector();
  vi.spyOn(reflector, "getAllAndOverride").mockImplementation((key) =>
    key === RATE_LIMIT ? options : undefined,
  );
  return new RateLimitGuard(reflector, config);
}

describe("limite de requisicoes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("libera dentro do limite e barra ao ultrapassar", () => {
    const guard = guardWith({ limit: 3, windowSeconds: 60 });
    const ctx = contextFor("10.0.0.1");
    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow(HttpException);
  });

  it("responde 429 com o codigo estavel e o tempo de espera", () => {
    const guard = guardWith({ limit: 1, windowSeconds: 60 });
    const ctx = contextFor("10.0.0.2");
    guard.canActivate(ctx);
    try {
      guard.canActivate(ctx);
      expect.unreachable("deveria ter barrado");
    } catch (error) {
      const http = error as HttpException;
      expect(http.getStatus()).toBe(429);
      const body = http.getResponse() as { code: string; retryAfterSeconds: number };
      expect(body.code).toBe("RATE_LIMITED");
      expect(body.retryAfterSeconds).toBeGreaterThan(0);
    }
  });

  it("conta por IP: um cliente barrado nao afeta o outro", () => {
    const guard = guardWith({ limit: 1, windowSeconds: 60 });
    expect(guard.canActivate(contextFor("10.0.0.3"))).toBe(true);
    expect(() => guard.canActivate(contextFor("10.0.0.3"))).toThrow();
    // Outro IP tem contador proprio.
    expect(guard.canActivate(contextFor("10.0.0.4"))).toBe(true);
  });

  it("conta por rota: estourar o login nao bloqueia as demais rotas", () => {
    const guard = guardWith({ limit: 1, windowSeconds: 60 });
    expect(guard.canActivate(contextFor("10.0.0.5", "/api/v1/auth/login"))).toBe(true);
    expect(() => guard.canActivate(contextFor("10.0.0.5", "/api/v1/auth/login"))).toThrow();
    expect(guard.canActivate(contextFor("10.0.0.5", "/api/v1/auth/refresh"))).toBe(true);
  });

  it("libera de novo quando a janela expira", () => {
    vi.useFakeTimers();
    const guard = guardWith({ limit: 1, windowSeconds: 60 });
    const ctx = contextFor("10.0.0.6");
    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow();

    vi.advanceTimersByTime(61_000);
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it("aplica o teto geral quando a rota nao declara o proprio", () => {
    const guard = guardWith(undefined, { enabled: true, defaultPerMinute: 2 });
    const ctx = contextFor("10.0.0.7", "/api/v1/qualquer");
    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow();
  });

  it("desligado pela configuracao, nao barra nada", () => {
    const guard = guardWith(
      { limit: 1, windowSeconds: 60 },
      { enabled: false, defaultPerMinute: 300 },
    );
    const ctx = contextFor("10.0.0.8");
    for (let i = 0; i < 20; i++) expect(guard.canActivate(ctx)).toBe(true);
  });

  it("descarta contadores vencidos para o mapa nao crescer sem limite", () => {
    vi.useFakeTimers();
    const guard = guardWith({ limit: 5, windowSeconds: 1 });
    for (let i = 0; i < 50; i++) guard.canActivate(contextFor(`10.1.0.${i}`));

    const counters = (guard as unknown as { counters: Map<string, unknown> }).counters;
    expect(counters.size).toBe(50);

    vi.advanceTimersByTime(120_000);
    guard.canActivate(contextFor("10.2.0.1"));
    // A varredura roda no maximo uma vez por minuto e limpa o que venceu.
    expect(counters.size).toBeLessThan(50);
  });
});
