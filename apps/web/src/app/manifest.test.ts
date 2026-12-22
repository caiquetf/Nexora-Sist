import { describe, expect, it } from "vitest";
import manifest from "./manifest";

describe("manifesto do aplicativo", () => {
  it("abre como aplicativo, na raiz, com ícones que o Android aceita", () => {
    const m = manifest();
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");
    const tamanhos = (m.icons ?? []).map((i) => i.sizes);
    expect(tamanhos).toContain("192x192");
    expect(tamanhos).toContain("512x512");
    expect((m.icons ?? []).some((i) => i.purpose === "maskable")).toBe(true);
  });
});
