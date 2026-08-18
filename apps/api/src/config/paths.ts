import { existsSync, readFileSync } from "node:fs";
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
