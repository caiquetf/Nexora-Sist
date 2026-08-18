import { existsSync } from "node:fs";
import { resolve } from "node:path";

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
