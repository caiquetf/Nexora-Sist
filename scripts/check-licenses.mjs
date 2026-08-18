#!/usr/bin/env node
/**
 * Verificacao de licenca das dependencias (THIRD_PARTY_LICENSES.md 1).
 *
 * O NEXORA e distribuido em forma binaria e proprietaria, entao copyleft forte
 * e incompativel: vincular GPL/AGPL/SSPL ao nosso codigo exigiria abrir o
 * produto inteiro. Este script reprova o PR que introduzir uma dessas.
 *
 * Percorre a arvore inteira, incluindo dependencia transitiva - e quase sempre
 * por ali que uma licenca indesejada entra.
 */
import { execFileSync } from "node:child_process";

/** Reprovacao imediata: copyleft forte ou restricao comercial. */
const FORBIDDEN = [
  /^GPL-[23]/i,
  /^AGPL/i,
  /^SSPL/i,
  /^BUSL/i,
  /^CC-BY-NC/i,
  /Commons[- ]Clause/i,
  /^EUPL/i,
];

/** Exige aprovacao registrada antes de entrar (secao 1.3). */
const REVIEW = [/^LGPL/i, /^MPL/i, /^EPL/i, /^CDDL/i];

function licensesFromPnpm() {
  const raw = execFileSync("pnpm", ["licenses", "list", "--json", "--prod"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const parsed = JSON.parse(raw);
  // pnpm devolve { "<licenca>": [ { name, versions, ... } ] }
  return Object.entries(parsed).flatMap(([license, packages]) =>
    (packages ?? []).map((p) => ({ license, name: p.name, versions: p.versions ?? [] })),
  );
}

const entries = licensesFromPnpm();
const forbidden = [];
const review = [];
const unknown = [];

for (const entry of entries) {
  const license = String(entry.license ?? "").trim();
  if (!license || license === "Unknown" || license === "UNKNOWN") {
    // Sem licenca declarada = sem permissao. Nunca incorporar.
    unknown.push(entry);
  } else if (FORBIDDEN.some((re) => re.test(license))) {
    forbidden.push(entry);
  } else if (REVIEW.some((re) => re.test(license))) {
    review.push(entry);
  }
}

const fmt = (list) =>
  list.map((e) => `  - ${e.name}@${e.versions.join(",")} : ${e.license}`).join("\n");

if (review.length > 0) {
  console.warn(`\nLicencas que exigem aprovacao registrada (secao 1.3):\n${fmt(review)}\n`);
}
if (unknown.length > 0) {
  console.error(`\nDependencias sem licenca declarada:\n${fmt(unknown)}\n`);
}
if (forbidden.length > 0) {
  console.error(`\nLicencas PROIBIDAS encontradas:\n${fmt(forbidden)}\n`);
}

if (forbidden.length > 0 || unknown.length > 0) {
  console.error("Reprovado. Ver THIRD_PARTY_LICENSES.md secao 1.");
  process.exit(1);
}

console.log(`Licencas verificadas: ${entries.length} pacotes, nenhuma proibida.`);
