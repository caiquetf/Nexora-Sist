import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Testes de arquitetura.
 *
 * O lint pega o import proibido no arquivo em que ele aparece; estes casos
 * verificam a propriedade do CONJUNTO - que e o que MODULE_SYSTEM.md 6 afirma.
 * Sem eles, a afirmacao "verificado no CI" seria so uma frase num documento.
 */

const ROOT = resolve(__dirname, "../../../..");

function sourceFiles(dir: string): string[] {
  if (!safeStat(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (entry === "node_modules" || entry === "dist") return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return full.endsWith(".ts") && !full.endsWith(".test.ts") ? [full] : [];
  });
}

function safeStat(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  return [...text.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]!);
}

describe("fronteiras da arquitetura", () => {
  const coreFiles = sourceFiles(join(ROOT, "packages/core/src"));

  it("o kernel tem codigo para inspecionar", () => {
    expect(coreFiles.length).toBeGreaterThan(5);
  });

  it("o kernel nao importa nenhum modulo de negocio", () => {
    const offenders = coreFiles.filter((f) =>
      importsOf(f).some((i) => i.includes("/modules/") || i.startsWith("@nexora/module-")),
    );
    expect(offenders).toEqual([]);
  });

  it("o kernel nao depende do framework HTTP", () => {
    // O kernel e consumido pela API, por processos one-shot (migrate) e, no
    // futuro, por um worker. Amarra-lo a NestJS ou a Express fecharia essas
    // portas sem necessidade.
    const proibidos = ["@nestjs/", "express", "next"];
    const offenders = coreFiles
      .filter((f) => importsOf(f).some((i) => proibidos.some((p) => i.startsWith(p))))
      .map((f) => f.replace(ROOT, ""));
    expect(offenders).toEqual([]);
  });

  it("nenhum modulo de negocio importa outro modulo", () => {
    const modulesDir = join(ROOT, "modules");
    const modules = safeStat(modulesDir)
      ? readdirSync(modulesDir).filter((d) => safeStat(join(modulesDir, d)))
      : [];

    const offenders: string[] = [];
    for (const mod of modules) {
      for (const file of sourceFiles(join(modulesDir, mod))) {
        for (const imported of importsOf(file)) {
          const alvo = /@nexora\/module-([\w-]+)|\/modules\/([\w-]+)\//.exec(imported);
          const nome = alvo?.[1] ?? alvo?.[2];
          if (nome && nome !== mod) offenders.push(`${file.replace(ROOT, "")} -> ${imported}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
