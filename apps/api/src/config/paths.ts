import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { MigrationSource } from "@nexora/core";

/**
 * Diretorio das migrations.
 *
 * Na imagem Docker elas ficam ao lado do bundle; em desenvolvimento, na raiz do
 * monorepo. Procura nos dois e falha nomeando o que tentou, em vez de aplicar
 * zero migrations em silencio e deixar o banco vazio - que foi exatamente o
 * defeito encontrado na revisao.
 */
export function migrationsDirectory(): string {
  const candidates = [
    process.env.MIGRATIONS_DIR,
    resolve(process.cwd(), "database/migrations"),
    resolve(process.cwd(), "../../database/migrations"),
  ].filter((c): c is string => Boolean(c));

  const found = candidates.find((c) => existsSync(c));
  if (!found) {
    throw new Error(
      `Diretorio de migrations nao encontrado. Procurado em:\n${candidates.map((c) => `  - ${c}`).join("\n")}\n` +
        "Defina MIGRATIONS_DIR.",
    );
  }
  return found;
}

/**
 * Versao do artefato, lida do package.json em tempo de execucao.
 *
 * Uma constante repetida no codigo divergiria da versao publicada no primeiro
 * release em que alguem esquecesse de atualizar as duas - e a versao que o
 * /health informa e a primeira coisa que o suporte pergunta.
 */
export function appVersion(): string {
  const candidates = [
    resolve(__dirname, "../../package.json"),
    resolve(process.cwd(), "package.json"),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(readFileSync(candidate, "utf8")) as { version?: string };
      if (parsed.version) return parsed.version;
    } catch {
      // package.json ilegivel nao pode derrubar a aplicacao por causa de um
      // rotulo; segue para o proximo candidato.
    }
  }
  return "desconhecida";
}

/**
 * Origens de migration, na ordem em que devem ser aplicadas.
 *
 * O kernel primeiro, depois os modulos em ordem topologica - um modulo cuja
 * tabela referencia a de outro precisa que a dependencia ja exista.
 *
 * Um modulo sem pasta de migrations simplesmente nao entra na lista: nem todo
 * modulo tem tabela propria.
 */
export function migrationSources(moduleIds: readonly string[]): MigrationSource[] {
  const sources: MigrationSource[] = [{ id: "kernel", directory: migrationsDirectory() }];

  for (const id of moduleIds) {
    const directory = moduleMigrationsDirectory(id);
    if (directory) sources.push({ id, directory });
  }
  return sources;
}

/**
 * Onde ficam as migrations de um modulo, ou `null` se ele nao tem.
 *
 * `MODULES_DIR` existe pelo mesmo motivo que `MIGRATIONS_DIR`, e a falta dele
 * ja custou caro uma vez: os candidatos abaixo dependem do DIRETORIO DE
 * TRABALHO, e quem sobe a API a partir de outro lugar - a suite de ponta a
 * ponta roda de `e2e/` - simplesmente nao acha a pasta. E o modo de falha e
 * mudo: sem a pasta, a migration nao entra na lista, o boot nao acusa pendencia
 * nenhuma (a mesma resolucao decide as duas coisas), a API sobe feliz, e a
 * primeira consulta do modulo morre com "relation does not exist".
 */
export function moduleMigrationsDirectory(moduleId: string): string | null {
  const raiz = process.env.MODULES_DIR;
  const candidates = [
    ...(raiz
      ? [resolve(raiz, `${moduleId}/src/migrations`), resolve(raiz, `${moduleId}/migrations`)]
      : []),
    // Na imagem, os modulos viajam compilados ao lado do bundle.
    resolve(__dirname, `../../modules/${moduleId}/migrations`),
    // Em desenvolvimento, na raiz do monorepo.
    resolve(process.cwd(), `../../modules/${moduleId}/src/migrations`),
    resolve(process.cwd(), `modules/${moduleId}/src/migrations`),
  ];
  return candidates.find((c) => existsSync(c)) ?? null;
}
