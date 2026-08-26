import { describe, expect, it } from "vitest";
import manifest from "./module.manifest.js";

describe("modulo fiscal", () => {
  it("tem um manifesto valido", () => {
    // defineModule valida na importacao: se o manifesto estivesse incoerente,
    // este arquivo nem carregaria.
    expect(manifest.id).toBe("fiscal");
    expect(manifest.permissions.length).toBeGreaterThan(0);
  });

  it("declara permissoes dentro do proprio namespace", () => {
    for (const permission of manifest.permissions) {
      expect(permission.key.startsWith("fiscal.")).toBe(true);
    }
  });
});
