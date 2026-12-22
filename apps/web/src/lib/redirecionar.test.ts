import { describe, expect, it } from "vitest";
import { redirecionarPara } from "./redirecionar";

describe("redirecionarPara", () => {
  it("devolve 307 com Location relativo", () => {
    const r = redirecionarPara("/entrar?next=%2Fpdv");
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toBe("/entrar?next=%2Fpdv");
  });

  it("recusa destino externo, mesmo o relativo a protocolo", () => {
    expect(() => redirecionarPara("https://outro.site")).toThrow();
    expect(() => redirecionarPara("//outro.site")).toThrow();
  });
});
