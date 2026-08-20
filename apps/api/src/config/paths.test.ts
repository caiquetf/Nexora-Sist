import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrationSources, moduleMigrationsDirectory } from "./paths";

/**
 * Onde as migrations de modulo sao procuradas.
 *
 * O modo de falha que estes casos existem para impedir e MUDO: os candidatos
 * dependem do diretorio de trabalho, e quem sobe a API de outro lugar - a suite
 * de ponta a ponta roda de `e2e/` - nao acha a pasta. Sem a pasta, a migration
 * nao entra na lista; sem a migration na lista, o boot nao acusa pendencia
 * nenhuma, porque a MESMA resolucao decide as duas coisas. A API sobe, e a
 * primeira consulta do modulo morre com "relation does not exist".
 */

const criados: string[] = [];

function pastaDeModulos(moduleId: string): string {
  const raiz = mkdtempSync(join(tmpdir(), "nexora-modules-"));
  criados.push(raiz);
  const destino = join(raiz, moduleId, "src", "migrations");
  mkdirSync(destino, { recursive: true });
  writeFileSync(join(destino, "0001_initial.sql"), "SELECT 1;\n");
  return raiz;
}

afterEach(() => {
  delete process.env.MODULES_DIR;
  while (criados.length > 0) rmSync(criados.pop()!, { recursive: true, force: true });
});

describe("migrations de modulo", () => {
  it("acha a pasta por MODULES_DIR, independente do diretorio de trabalho", () => {
    process.env.MODULES_DIR = pastaDeModulos("estoque");
    expect(moduleMigrationsDirectory("estoque")).toContain("estoque");
  });

  it("MODULES_DIR tem precedencia sobre a busca por diretorio de trabalho", () => {
    // `registry` existe no repositorio. Com a variavel apontando para outro
    // lugar, e o outro lugar que vale - senao definir a variavel nao
    // resolveria nada em quem roda de dentro do monorepo.
    process.env.MODULES_DIR = pastaDeModulos("registry");
    expect(moduleMigrationsDirectory("registry")).toContain(process.env.MODULES_DIR);
  });

  it("modulo sem pasta de migrations devolve nulo, e nao um caminho inexistente", () => {
    // Nem todo modulo tem tabela propria. Devolver um caminho que nao existe
    // faria o runner falhar na leitura em vez de simplesmente pular.
    process.env.MODULES_DIR = pastaDeModulos("estoque");
    expect(moduleMigrationsDirectory("sem-tabela")).toBeNull();
  });

  it("o kernel vem primeiro, e os modulos na ordem recebida", () => {
    // Um modulo cuja tabela referencia a de outro precisa que a dependencia ja
    // exista. A ordem aqui e a topologica que o resolvedor calculou.
    process.env.MODULES_DIR = pastaDeModulos("estoque");
    const origens = migrationSources(["estoque", "sem-tabela"]);
    expect(origens.map((o) => o.id)).toEqual(["kernel", "estoque"]);
  });
});
