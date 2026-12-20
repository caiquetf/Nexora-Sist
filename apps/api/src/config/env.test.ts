import { describe, expect, it } from "vitest";
import { loadEnv } from "./env";

const base = { DATABASE_URL: "postgresql://x@localhost/x" };

describe("API_HOST", () => {
  it("sem a variavel, escuta em todas as interfaces, como no contentor", () => {
    expect(loadEnv(base).API_HOST).toBe("0.0.0.0");
  });

  it("aceita o loopback que o instalador Windows grava", () => {
    expect(loadEnv({ ...base, API_HOST: "127.0.0.1" }).API_HOST).toBe("127.0.0.1");
    expect(loadEnv({ ...base, API_HOST: "::1" }).API_HOST).toBe("::1");
    expect(loadEnv({ ...base, API_HOST: "localhost" }).API_HOST).toBe("localhost");
  });

  it("recusa nome que dependeria de DNS para decidir onde escutar", () => {
    expect(() => loadEnv({ ...base, API_HOST: "servidor.loja" })).toThrow(/API_HOST/);
  });

  it("recusa endereco malformado em vez de cair no padrao", () => {
    expect(() => loadEnv({ ...base, API_HOST: "127.0.0.256" })).toThrow(/API_HOST/);
    expect(() => loadEnv({ ...base, API_HOST: "" })).toThrow(/API_HOST/);
  });
});
