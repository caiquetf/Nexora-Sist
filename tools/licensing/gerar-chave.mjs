#!/usr/bin/env node
/**
 * Gera o par de chaves que ASSINA as licencas do NEXORA (LICENSING.md 4.4).
 *
 *   node tools/licensing/gerar-chave.mjs [pasta]
 *
 * So `node:crypto`, sem `jose` nem `pnpm install`: roda com o Node puro, no
 * computador de quem vende, sem precisar do repositorio inteiro. O
 * `scripts/generate-keys.mjs` faz o mesmo par, mas exige as dependencias - e a
 * maquina que guarda a chave de assinatura e justamente a que menos deve ter
 * um projeto inteiro instalado.
 *
 * A metade PRIVADA fica so nesta maquina e nunca e impressa: quem a tem emite
 * licenca perpetua Enterprise para qualquer instalacao. A PUBLICA e impressa
 * para ser embarcada em apps/api/src/licensing/keys.ts.
 *
 * Recusa sobrescrever: regerar o par invalidaria toda licenca ja emitida, e
 * exigiria um instalador novo em cada loja.
 */
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

// Fora de Documentos de proposito: no Windows essa pasta costuma ser
// sincronizada pelo OneDrive, e a chave privada iria para a nuvem sem ninguem
// decidir isso.
const pasta = resolve(process.argv[2] ?? join(homedir(), "Nexora-Licenca"));
const privada = join(pasta, "chave-privada-NAO-COMPARTILHE.pem");
const publica = join(pasta, "chave-publica.pem");

if (existsSync(privada)) {
  console.error(`Ja existe uma chave em ${privada}. Nada foi alterado.`);
  process.exit(1);
}

mkdirSync(pasta, { recursive: true, mode: 0o700 });
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
// `wx`: falha se o arquivo surgir entre a conferencia acima e esta linha.
writeFileSync(privada, privateKey.export({ type: "pkcs8", format: "pem" }), {
  flag: "wx",
  mode: 0o600,
});
const pem = publicKey.export({ type: "spki", format: "pem" });
writeFileSync(publica, pem);

console.log(`Chave privada: ${privada}`);
console.log("  -> faca uma copia num pendrive guardado. NUNCA envie para ninguem.\n");
console.log("Chave publica (esta pode ser enviada):\n");
console.log(pem);
