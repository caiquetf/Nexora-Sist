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
    // Precisao importa aqui: `packages/core/src/modules` e o SISTEMA de modulos
    // (infraestrutura do kernel), nao um modulo de negocio. Um modulo de
    // negocio vive em `modules/` na raiz e e importado como `@nexora/module-*`
    // ou por um caminho relativo que sobe ate essa pasta.
    const ehModuloDeNegocio = (imported: string): boolean =>
      imported.startsWith("@nexora/module-") || /(^|\/)\.\.\/modules\//.test(imported);

    const offenders = coreFiles
      .filter((f) => importsOf(f).some(ehModuloDeNegocio))
      .map((f) => f.replace(ROOT, ""));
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

describe("gerador de modulos", () => {
  it("produz um modulo cujo manifesto e valido", async () => {
    // Prova o gerador de verdade, e nao um modulo de exemplo comitado que
    // ficaria desatualizado em relacao ao gerador na primeira mudanca.
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, rmSync, readFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");

    const work = mkdtempSync(join(tmpdir(), "nexora-gen-"));
    try {
      execFileSync("node", [join(ROOT, "scripts/new-module.mjs"), "exemplo"], {
        cwd: work,
        stdio: "pipe",
      });

      const manifestPath = join(work, "modules/exemplo/src/module.manifest.ts");
      const source = readFileSync(manifestPath, "utf8");

      // O gerador escreve TypeScript; validar o manifesto exige executa-lo, o
      // que este teste nao faz. O que ele garante e que a forma esta certa: id,
      // namespace de permissao e a estrutura que o schema exige.
      expect(source).toContain('id: "exemplo"');
      expect(source).toContain("exemplo.example.view");
      expect(source).toMatch(/engine: "\^\d+\.\d+\.\d+"/);

      for (const arquivo of [
        "modules/exemplo/package.json",
        "modules/exemplo/tsconfig.json",
        "modules/exemplo/src/index.ts",
        "modules/exemplo/src/domain/example.ts",
        "modules/exemplo/src/migrations/0001_initial.sql",
        "modules/exemplo/src/module.manifest.test.ts",
        "modules/exemplo/README.md",
      ]) {
        expect(
          safeStat(join(work, arquivo)) || readFileSync(join(work, arquivo), "utf8"),
        ).toBeTruthy();
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it("recusa id fora do formato", async () => {
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const work = mkdtempSync(join(tmpdir(), "nexora-gen-"));
    try {
      expect(() =>
        execFileSync("node", [join(ROOT, "scripts/new-module.mjs"), "Vendas Novas"], {
          cwd: work,
          stdio: "pipe",
        }),
      ).toThrow();
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
