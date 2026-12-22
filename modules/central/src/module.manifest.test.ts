import { describe, expect, it } from "vitest";
import manifest from "./module.manifest.js";

describe("modulo central", () => {
  it("tem um manifesto valido, com permissoes no proprio namespace", () => {
    expect(manifest.id).toBe("central");
    for (const permission of manifest.permissions) {
      expect(permission.key.startsWith("central.")).toBe(true);
    }
  });

  it("emitir licenca nunca desce abaixo de administrador", () => {
    const emitir = manifest.permissions.find((p) => p.key === "central.license.issue");
    expect(emitir?.floor).toBe("admin");
    expect(emitir?.default).toEqual(["owner"]);
  });
});
