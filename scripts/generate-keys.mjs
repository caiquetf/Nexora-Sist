#!/usr/bin/env node
/**
 * Gera o par de chaves EdDSA que assina os tokens de acesso.
 *
 * A chave privada fica APENAS no servidor do cliente, em arquivo com permissao
 * restrita, e nunca entra no repositorio, na imagem Docker ou no CI
 * (SECURITY.md 8, LICENSING.md 4.4).
 *
 *   node scripts/generate-keys.mjs ./secrets
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { exportPKCS8, exportSPKI, generateKeyPair } from "jose";

const dir = resolve(process.argv[2] ?? "./secrets");
await mkdir(dir, { recursive: true, mode: 0o700 });

const { privateKey, publicKey } = await generateKeyPair("EdDSA", {
  crv: "Ed25519",
  extractable: true,
});

const privatePath = join(dir, "jwt-private.pem");
const publicPath = join(dir, "jwt-public.pem");

// 0600: apenas o dono le. A chave privada assina a identidade de todo mundo.
await writeFile(privatePath, await exportPKCS8(privateKey), { mode: 0o600 });
await writeFile(publicPath, await exportSPKI(publicKey), { mode: 0o644 });

console.log(`Par gerado:
  JWT_PRIVATE_KEY_PATH=${privatePath}
  JWT_PUBLIC_KEY_PATH=${publicPath}

A chave privada nao deve ser versionada, copiada para o CI, nem sair deste servidor.`);
