import { createHash, createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";

/**
 * A chave de licenca DE TESTE da suite de ponta a ponta.
 *
 * Derivada de uma frase fixa, e nao gravada como arquivo .pem no repositorio:
 * nenhum segredo e versionado, e a configuracao (que sobe a API) e a suite
 * (que faz o navegador assinar) chegam ao MESMO par sem combinar nada.
 *
 * Ela nao abre nada fora daqui: a API so aceita chave vinda de
 * `LICENSE_PUBLIC_KEYS` fora de producao, e em producao recusa a variavel na
 * partida (apps/api/src/licensing/keys.ts).
 */
const semente = createHash("sha256").update("nexora-e2e-chave-de-licenca-de-teste").digest();

// PKCS#8 de uma chave Ed25519: cabecalho fixo de 16 bytes + a semente de 32.
const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), semente]);

export const CHAVE_DE_TESTE_ID = "nxr-e2e";
export const PRIVADA_DE_TESTE: KeyObject = createPrivateKey({
  key: der,
  format: "der",
  type: "pkcs8",
});
export const PEM_PRIVADO_DE_TESTE = PRIVADA_DE_TESTE.export({
  type: "pkcs8",
  format: "pem",
}).toString();
export const PEM_PUBLICO_DE_TESTE = createPublicKey(PRIVADA_DE_TESTE)
  .export({ type: "spki", format: "pem" })
  .toString();
