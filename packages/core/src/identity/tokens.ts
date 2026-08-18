import { createHash, randomBytes, type webcrypto } from "node:crypto";
import { SignJWT, jwtVerify, type JWTPayload } from "jose";
import type { Role } from "./schema.js";

/**
 * Emissao e verificacao de token de acesso.
 *
 * EdDSA (Ed25519) e nao HS256: a chave que assina e diferente da que verifica,
 * entao um servico futuro (o sidecar fiscal, um worker, o SaaS) pode validar
 * token sem receber o segredo que o emite. Com HMAC, verificar exige poder
 * forjar.
 */

export interface AccessTokenClaims extends JWTPayload {
  /** Id do usuario. */
  sub: string;
  companyId: string;
  branchId?: string;
  role: Role;
  /**
   * Nonce da sessao, copiado do usuario no momento da emissao.
   *
   * O verificador compara com o valor vigente no banco: logout, troca de senha
   * ou desativacao giram o nonce e derrubam todo token emitido antes, sem
   * manter lista negra de token revogado.
   */
  snonce: string;
}

/**
 * A licenca e as permissoes NAO entram no token, de proposito.
 *
 * Token e cache com prazo: um modulo revogado hoje continuaria valendo ate o
 * token expirar. Licenca e permissao sao resolvidas no servidor a cada
 * requisicao, com cache curto e invalidavel (ARCHITECTURE.md 6.2).
 */

/** Chave WebCrypto. Alias nomeado para nao depender do global `CryptoKey`,
 *  que so existe quando o projeto inclui a lib DOM. */
export type SigningKey = webcrypto.CryptoKey;

export interface TokenKeys {
  readonly privateKey: SigningKey;
  readonly publicKey: SigningKey;
}

const ALG = "EdDSA";
const ISSUER = "nexora";
const AUDIENCE = "nexora-api";

export async function signAccessToken(
  claims: Omit<AccessTokenClaims, "iat" | "exp" | "iss" | "aud">,
  privateKey: SigningKey,
  ttlSeconds: number,
): Promise<string> {
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: ALG })
    .setIssuedAt()
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setExpirationTime(`${ttlSeconds}s`)
    .setSubject(claims.sub as string)
    .sign(privateKey);
}

/** Devolve as claims, ou `null` para token invalido, expirado ou de outra origem. */
export async function verifyAccessToken(
  token: string,
  publicKey: SigningKey,
): Promise<AccessTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, publicKey, {
      algorithms: [ALG],
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    return payload as AccessTokenClaims;
  } catch {
    return null;
  }
}

/**
 * Refresh token: 32 bytes aleatorios, opacos.
 *
 * Nao e um JWT porque nao precisa carregar informacao: ele so aponta para uma
 * linha no banco, e essa linha e quem decide se ainda vale. Assim a revogacao
 * e imediata, sem esperar expirar.
 */
export function generateRefreshToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * O que e persistido de um refresh token.
 *
 * Guardar o hash, e nao o token, significa que um vazamento do banco nao
 * entrega sessao de ninguem. SHA-256 basta aqui - diferente de senha, o valor
 * ja tem 256 bits de entropia, entao nao ha o que forcar.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
