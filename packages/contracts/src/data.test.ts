import { afterEach, describe, expect, it } from "vitest";
import { dataLocal } from "./data.js";

describe("dataLocal", () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it("as 22h de Brasilia ainda e hoje, e nao amanha", () => {
    // O caso que motivou a funcao: em UTC ja e 1o de outubro.
    process.env.TZ = "America/Sao_Paulo";
    const noite = new Date("2026-09-30T22:00:00-03:00");
    expect(noite.toISOString().slice(0, 10)).toBe("2026-10-01");
    expect(dataLocal(noite)).toBe("2026-09-30");
  });

  it("segue o fuso do processo, e nao um fuso fixo", () => {
    process.env.TZ = "America/Manaus";
    expect(dataLocal(new Date("2026-10-01T00:30:00-03:00"))).toBe("2026-09-30");
    process.env.TZ = "UTC";
    expect(dataLocal(new Date("2026-10-01T00:30:00-03:00"))).toBe("2026-10-01");
  });

  it("completa mes e dia com zero", () => {
    process.env.TZ = "UTC";
    expect(dataLocal(new Date("2026-02-03T12:00:00Z"))).toBe("2026-02-03");
  });

  it("recusa instante invalido em vez de devolver NaN-NaN-NaN", () => {
    expect(() => dataLocal(new Date("nao e data"))).toThrow(RangeError);
  });
});
