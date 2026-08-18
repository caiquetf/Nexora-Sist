import { generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";
import { uuidv7 } from "uuidv7";
import { equalizeTiming, hashPassword, verifyPassword } from "./password.js";
import {
  generateRefreshToken,
  hashToken,
  signAccessToken,
  verifyAccessToken,
  type SigningKey,
} from "./tokens.js";

async function keys(): Promise<{ privateKey: SigningKey; publicKey: SigningKey }> {
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  return { privateKey: pair.privateKey as SigningKey, publicKey: pair.publicKey as SigningKey };
}

describe("senha", () => {
  it("confere a senha correta e recusa a errada", async () => {
    const hash = await hashPassword("uma senha longa o bastante");
    expect(await verifyPassword("uma senha longa o bastante", hash)).toBe(true);
    expect(await verifyPassword("outra coisa", hash)).toBe(false);
  });

  it("gera hash diferente para a mesma senha (salt por hash)", async () => {
    expect(await hashPassword("igual")).not.toBe(await hashPassword("igual"));
  });

  it("nao trunca frase-senha longa, ao contrario do bcrypt", async () => {
    const base = "a".repeat(72);
    const hash = await hashPassword(base + "SUFIXO-QUE-IMPORTA");
    // Em bcrypt os dois colidiriam: tudo alem de 72 bytes seria descartado.
    expect(await verifyPassword(base + "SUFIXO-DIFERENTE", hash)).toBe(false);
    expect(await verifyPassword(base + "SUFIXO-QUE-IMPORTA", hash)).toBe(true);
  });

  it("devolve false em hash corrompido, em vez de lancar", async () => {
    expect(await verifyPassword("x", "nao-e-um-hash")).toBe(false);
    expect(await verifyPassword("x", "")).toBe(false);
  });

  it("o custo de equalizacao roda sem lancar", async () => {
    await expect(equalizeTiming()).resolves.toBeUndefined();
  });
});

describe("token de acesso", () => {
  const claims = {
    sub: uuidv7(),
    companyId: uuidv7(),
    role: "manager" as const,
    snonce: uuidv7(),
  };

  it("assina e verifica o proprio token", async () => {
    const { privateKey, publicKey } = await keys();
    const token = await signAccessToken(claims, privateKey, 900);
    const verified = await verifyAccessToken(token, publicKey);
    expect(verified?.sub).toBe(claims.sub);
    expect(verified?.companyId).toBe(claims.companyId);
    expect(verified?.snonce).toBe(claims.snonce);
  });

  it("recusa token assinado por outra chave", async () => {
    const a = await keys();
    const b = await keys();
    const token = await signAccessToken(claims, a.privateKey, 900);
    expect(await verifyAccessToken(token, b.publicKey)).toBeNull();
  });

  it("recusa token adulterado", async () => {
    const { privateKey, publicKey } = await keys();
    const token = await signAccessToken(claims, privateKey, 900);
    const [header, payload, signature] = token.split(".");
    const forged = JSON.parse(Buffer.from(payload!, "base64url").toString());
    forged.role = "owner";
    const tampered = [
      header,
      Buffer.from(JSON.stringify(forged)).toString("base64url"),
      signature,
    ].join(".");
    expect(await verifyAccessToken(tampered, publicKey)).toBeNull();
  });

  it("recusa token expirado", async () => {
    const { privateKey, publicKey } = await keys();
    const token = await signAccessToken(claims, privateKey, -1);
    expect(await verifyAccessToken(token, publicKey)).toBeNull();
  });

  it("nao carrega licenca nem permissao - elas sao resolvidas no servidor", async () => {
    const { privateKey, publicKey } = await keys();
    const token = await signAccessToken(claims, privateKey, 900);
    const verified = await verifyAccessToken(token, publicKey);
    expect(verified).not.toHaveProperty("modules");
    expect(verified).not.toHaveProperty("permissions");
    expect(verified).not.toHaveProperty("license");
  });
});

describe("refresh token", () => {
  it("gera valor opaco de alta entropia, distinto a cada chamada", () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    expect(a).not.toBe(b);
    expect(Buffer.from(a, "base64url")).toHaveLength(32);
  });

  it("hash e estavel e nao devolve o token", () => {
    const token = generateRefreshToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toContain(token);
    expect(hashToken(token)).toHaveLength(64);
  });
});
