import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const exec = promisify(execFile);
const ROOT = resolve(__dirname, "../../../..");
const GERADOR = join(ROOT, "scripts/new-module.mjs");

/**
 * Regressoes do gerador de modulo.
 *
 * O gerador escreve CODIGO. O que entra por argumento sai dentro de literais
 * TypeScript, de SQL e de Markdown, entao argumento invalido nao pode virar
 * arquivo torto para alguem consertar a mao depois - tem de virar erro na hora.
 */
describe("gerador de modulo", () => {
  let cwd: string;

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "nexora-gen-"));
  });
  afterEach(() => rm(cwd, { recursive: true, force: true }));

  /** Roda o gerador com `cwd` isolado; devolve saida e codigo de saida. */
  async function gerar(...args: string[]): Promise<{ code: number; stderr: string }> {
    try {
      await exec(process.execPath, [GERADOR, ...args], { cwd });
      return { code: 0, stderr: "" };
    } catch (error) {
      const e = error as { code?: number; stderr?: string };
      return { code: e.code ?? 1, stderr: e.stderr ?? "" };
    }
  }

  it("gera a estrutura com o nome derivado do id", async () => {
    expect((await gerar("estoque")).code).toBe(0);
    const manifesto = await readFile(join(cwd, "modules/estoque/src/module.manifest.ts"), "utf8");
    expect(manifesto).toContain('id: "estoque"');
    expect(manifesto).toContain('name: "Estoque"');
  });

  it("aceita --name com valor e o usa nos arquivos gerados", async () => {
    expect((await gerar("fiscal", "--name", "Fiscal & Tributario")).code).toBe(0);
    const manifesto = await readFile(join(cwd, "modules/fiscal/src/module.manifest.ts"), "utf8");
    expect(manifesto).toContain('name: "Fiscal & Tributario"');
  });

  it("recusa --name sem valor em vez de escrever a palavra `undefined`", async () => {
    // O defeito: `--name` no fim da linha lia `undefined`, e o gerador seguia
    // adiante escrevendo "undefined" no manifesto, no menu, no README e no
    // titulo do teste. A pessoa descobria lendo o codigo depois.
    const { code, stderr } = await gerar("estoque", "--name");
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/--name precisa de um valor/);
  });

  it("recusa nome com aspas, que quebrariam o literal gerado", async () => {
    // O valor entrava sem tratamento em literais de string TypeScript: uma aspa
    // fecha o literal e o arquivo gerado nem compila; crase ou `${` mudam o
    // significado dos templates.
    const { code, stderr } = await gerar("estoque", "--name", 'Meu "Modulo"');
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/Nome invalido/);
  });

  it("recusa opcao desconhecida em vez de ignora-la calada", async () => {
    const { code, stderr } = await gerar("estoque", "--nome", "Estoque");
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/Opcao desconhecida/);
  });

  it("nao sobrescreve um modulo existente", async () => {
    expect((await gerar("estoque")).code).toBe(0);
    const { code, stderr } = await gerar("estoque");
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/Ja existe um modulo/);
  });

  it("recusa id fora do formato", async () => {
    expect((await gerar("Estoque")).code).not.toBe(0);
    expect((await gerar("estoque_x")).code).not.toBe(0);
  });
});
