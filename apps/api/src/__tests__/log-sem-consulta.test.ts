import { EventEmitter } from "node:events";
import { Logger } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RequestLoggerMiddleware,
  caminhoSemConsulta,
  type RequestWithTrace,
} from "../common/request-logger.middleware";

/**
 * O log tecnico nao registra query string.
 *
 * O comentario prometia, e o campo gravado era `originalUrl`. O teste passa
 * pela requisicao inteira do middleware - e nao so pela funcao - porque o
 * defeito era justamente o campo escolhido na hora de montar a linha.
 */
describe("log tecnico sem query string", () => {
  afterEach(() => vi.restoreAllMocks());

  it("a linha registrada tem o caminho, e nao o CPF da consulta", () => {
    const linhas: string[] = [];
    vi.spyOn(Logger.prototype, "log").mockImplementation((m: unknown) => {
      linhas.push(String(m));
    });

    const resposta = Object.assign(new EventEmitter(), {
      statusCode: 200,
      setHeader: () => undefined,
    });
    const requisicao = {
      method: "GET",
      originalUrl: "/api/v1/registry/partners?document=12345678909&q=Maria%20Silva",
      headers: {},
      ip: "10.0.0.1",
    } as unknown as RequestWithTrace;

    new RequestLoggerMiddleware().use(requisicao, resposta as never, () => undefined);
    resposta.emit("finish");

    expect(linhas).toHaveLength(1);
    expect(JSON.parse(linhas[0]!).path).toBe("/api/v1/registry/partners");
    expect(linhas[0]).not.toMatch(/12345678909|Maria/);
  });

  it("corta no primeiro ? ou #, e deixa o caminho sem consulta como esta", () => {
    expect(caminhoSemConsulta("/a/b?x=1?y=2")).toBe("/a/b");
    expect(caminhoSemConsulta("/a/b#frag")).toBe("/a/b");
    expect(caminhoSemConsulta("/a/b")).toBe("/a/b");
  });
});
