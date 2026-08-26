import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
    // (infraestrutura do kernel), nao um modulo de negocio. Um modulo de negocio
    // vive em `modules/` NA RAIZ e e importado como `@nexora/module-*` ou por um
    // caminho relativo que sai do pacote e chega naquela pasta.
    //
    // A verificacao RESOLVE o caminho, em vez de casar texto. A versao anterior
    // usava a expressao `(^|/)\.\./modules/`, que nao distingue as duas coisas: um
    // arquivo em `src/licensing/` importando `../modules/registry.js` fala do
    // sistema de modulos do kernel, e era acusado igual. Ninguem em subpasta do
    // core importava `../modules/` ate existir a fase de licenciamento, entao a
    // imprecisao ficou latente - e um teste que acusa o inocente e tao ruim
    // quanto um que absolve o culpado: o proximo a ver isso aprende a contornar
    // o teste em vez de a respeitar a regra.
    const MODULOS_DE_NEGOCIO = resolve(ROOT, "modules");
    const DENTRO_DO_CORE = resolve(ROOT, "packages/core/src");

    const ehModuloDeNegocio = (file: string, imported: string): boolean => {
      if (imported.startsWith("@nexora/module-")) return true;
      if (!imported.startsWith(".")) return false;
      const alvo = resolve(dirname(file), imported);
      return alvo.startsWith(MODULOS_DE_NEGOCIO + "/") && !alvo.startsWith(DENTRO_DO_CORE + "/");
    };

    const offenders = coreFiles
      .filter((f) => importsOf(f).some((i) => ehModuloDeNegocio(f, i)))
      .map((f) => f.replace(ROOT, ""));
    expect(offenders).toEqual([]);
  });

  it("a propria verificacao distingue o sistema de modulos de um modulo de negocio", () => {
    // Guarda a correcao acima: sem este caso, alguem poderia relaxar a regra
    // acidentalmente e nada reprovaria.
    const MODULOS_DE_NEGOCIO = resolve(ROOT, "modules");
    const DENTRO_DO_CORE = resolve(ROOT, "packages/core/src");
    const classifica = (file: string, imported: string): boolean => {
      if (imported.startsWith("@nexora/module-")) return true;
      if (!imported.startsWith(".")) return false;
      const alvo = resolve(dirname(file), imported);
      return alvo.startsWith(MODULOS_DE_NEGOCIO + "/") && !alvo.startsWith(DENTRO_DO_CORE + "/");
    };

    const noCore = join(DENTRO_DO_CORE, "licensing/state.ts");
    // Sistema de modulos do kernel: permitido.
    expect(classifica(noCore, "../modules/registry.js")).toBe(false);
    // Modulo de negocio, pelo pacote ou por caminho relativo: proibido.
    expect(classifica(noCore, "@nexora/module-sales")).toBe(true);
    expect(classifica(noCore, "../../../../modules/sales/src/index.js")).toBe(true);
  });

  it("o artefato entregue ao cliente NAO carrega as ferramentas do fabricante", () => {
    // O emissor de licenca assina, e assinar acontece numa maquina offline. Um
    // artefato que carregasse a ferramenta nao entregaria a chave junto - mas
    // entregaria o caminho pronto para usa-la, e nao ha razao para isso estar la.
    // Segredo pelo mesmo motivo, com peso maior: a chave privada de
    // licenciamento nunca entra em imagem, em CI nem em artefato.
    const dockerfiles = [
      "infrastructure/docker/api.Dockerfile",
      "infrastructure/docker/web.Dockerfile",
    ].map((f) => ({ f, texto: readFileSync(join(ROOT, f), "utf8") }));

    const proibidos = [
      /^\s*COPY\s+[^\n]*\btools\//m,
      /^\s*COPY\s+[^\n]*\bsecrets\//m,
      /^\s*COPY\s+\.\s/m,
    ];
    const offenders = dockerfiles
      .filter(({ texto }) => proibidos.some((p) => p.test(texto)))
      .map(({ f }) => f);
    expect(offenders).toEqual([]);
  });

  it("todo modulo de negocio entra na etapa de dependencias dos dois Dockerfiles", () => {
    // O comentario acima da lista, nos dois arquivos, diz "MODULO NOVO
    // ACRESCENTA UMA LINHA AQUI" - e descreve o modo de falha com precisao: o
    // `pnpm install` NAO reclama do projeto ausente, deixa um link quebrado, e
    // o erro so aparece na compilacao dentro da imagem.
    //
    // Aconteceu assim mesmo, com o `pos`: o comentario estava la, foi lido, e a
    // linha ficou de fora. Um aviso que depende de alguem lembrar e um aviso
    // que sera esquecido; a diferenca entre este caso e aquele comentario e que
    // este reprova.
    //
    // A etapa `build` ja resolveu o mesmo problema sem lista - `--filter
    // "@nexora/api..."` -, mas a etapa `deps` precisa dos package.json ANTES do
    // codigo-fonte, senao qualquer mudanca em `src/` invalida a camada de
    // instalacao. Enquanto a lista existir, ela e conferida aqui.
    // Pasta com `package.json`: e o que faz dela um pacote do workspace, e
    // portanto o que a etapa `deps` precisa conhecer.
    const modulos = readdirSync(join(ROOT, "modules")).filter((d) => {
      try {
        return statSync(join(ROOT, "modules", d, "package.json")).isFile();
      } catch {
        return false;
      }
    });
    expect(modulos.length).toBeGreaterThan(0);

    const faltando: string[] = [];
    for (const arquivo of [
      "infrastructure/docker/api.Dockerfile",
      "infrastructure/docker/web.Dockerfile",
    ]) {
      const texto = readFileSync(join(ROOT, arquivo), "utf8");
      // So a etapa `deps` importa: dali para baixo `COPY modules/ modules/` traz
      // tudo, e e justamente por isso que a falta passa despercebida ate o build.
      const deps = texto.slice(0, texto.indexOf("FROM deps AS build"));
      for (const modulo of modulos) {
        if (!deps.includes(`COPY modules/${modulo}/package.json`)) {
          faltando.push(`${arquivo} -> modules/${modulo}`);
        }
      }
    }
    expect(faltando).toEqual([]);
  });

  it("o .dockerignore protege segredo e ferramenta", () => {
    const ignore = readFileSync(join(ROOT, ".dockerignore"), "utf8");
    for (const entrada of ["secrets/", "*.pem", "tools/", "*.nexora-license"]) {
      expect(ignore).toContain(entrada);
    }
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

  it("nenhum modulo de negocio importa de dentro da aplicacao", () => {
    // A regra que o primeiro modulo cobrou. `MODULE_SYSTEM.md` 2 diz que o
    // modulo traz os proprios controllers; os decoradores que toda rota precisa
    // moravam em `apps/api/src`, onde nenhum modulo alcanca. A saida FACIL seria
    // escrever os controllers do modulo dentro da aplicacao - e, cedendo uma
    // vez, cederiam todos: o monolito modular para de ser modular exatamente
    // assim. A saida certa foi `@nexora/api-kit`.
    //
    // Vale nos dois sentidos: o modulo tambem nao pode alcancar o interior de um
    // pacote, so o indice publico dele (regra 3 da tabela da secao 6).
    const modulesDir = join(ROOT, "modules");
    const modules = safeStat(modulesDir)
      ? readdirSync(modulesDir).filter((d) => safeStat(join(modulesDir, d)))
      : [];

    const offenders: string[] = [];
    for (const mod of modules) {
      for (const file of sourceFiles(join(modulesDir, mod))) {
        for (const imported of importsOf(file)) {
          const proibido =
            /(^|\/)apps\//.test(imported) ||
            imported.includes("@nexora/api/") ||
            imported.includes("@nexora/web") ||
            /@nexora\/(core|contracts|api-kit)\/(?!$)/.test(imported);
          if (proibido) offenders.push(`${file.replace(ROOT, "")} -> ${imported}`);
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
