#!/usr/bin/env node
/**
 * Embute uma chave publica DESCARTAVEL em licensing/keys.ts. So para o build
 * que o workflow instala e testa numa maquina Windows - nunca para o que se
 * entrega a uma loja.
 *
 * Por que existe: em producao a API recusa subir com EMBEDDED_LICENSE_KEYS
 * vazio (licensing/keys.ts), e e isso que deve acontecer num artefato de
 * verdade. Mas sem a API de pe, o teste do instalador nao provaria nada alem
 * de "os arquivos foram copiados".
 *
 * A metade privada nasce e morre dentro deste processo: nao e escrita em lugar
 * nenhum, entao nenhuma licenca pode ser assinada para esta chave. A instalacao
 * de teste sobe "sem licenca" - que e justamente o estado que o LICENSING.md 2
 * exige que funcione.
 *
 * O workflow de lancamento (tag v*) NAO roda este script, e confere que a
 * chave embarcada nao e a de teste.
 */
import { generateKeyPairSync } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arquivo = join(raiz, "apps/api/src/licensing/keys.ts");
const vazio = "Object.freeze({})";

const fonte = readFileSync(arquivo, "utf8");
if (!fonte.includes(`EMBEDDED_LICENSE_KEYS: Readonly<Record<string, string>> = ${vazio}`)) {
  throw new Error("keys.ts ja tem chave embarcada; o build de teste nao a substitui.");
}

const { publicKey } = generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" });
const chave = `Object.freeze({\n  // CHAVE DESCARTAVEL DO TESTE DO INSTALADOR - nao versionar.\n  "teste-instalador": ${JSON.stringify(pem)},\n})`;

writeFileSync(arquivo, fonte.replace(vazio, chave));
console.log("[teste] chave publica descartavel embutida em licensing/keys.ts");
