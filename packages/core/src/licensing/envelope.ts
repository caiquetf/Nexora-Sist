import { createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { licenseSchema, type License } from "./license.js";

/**
 * Envelope assinado da licenca: `<payload base64url>.<assinatura base64url>`.
 *
 * Ed25519, pelo `crypto` nativo do Node - sem dependencia externa (LICENSING.md
 * 4.4). Assinatura de 64 bytes e chave publica de 32: a licenca inteira cabe num
 * campo de texto, que e o que permite entrega-la por e-mail ou colar numa tela.
 *
 * A assinatura cobre o SEGMENTO base64url do payload, exatamente como ele veio -
 * nao o JSON reserializado. A diferenca importa: reserializar depende da ordem
 * das chaves e da forma dos numeros, e duas serializacoes igualmente validas do
 * mesmo objeto produzem bytes diferentes. Assinando o segmento, a verificacao
 * nao depende de canonicalizacao nenhuma.
 */

/** Motivo pelo qual um envelope foi recusado. Sem "invalido" generico: o suporte precisa saber qual. */
export type EnvelopeRejection =
  "malformed" | "unknown_key" | "bad_signature" | "payload_not_json" | "payload_invalid";

export type EnvelopeResult =
  | { readonly ok: true; readonly license: License }
  | { readonly ok: false; readonly reason: EnvelopeRejection; readonly detail?: string };

/**
 * Conjunto de chaves publicas confiaveis, por `key_id`.
 *
 * Mais de uma, de proposito: rotacionar a chave de assinatura nao pode invalidar
 * licencas ja emitidas nem exigir atualizacao simultanea de todos os clientes. O
 * artefato embarca as chaves validas; a licenca diz qual usar.
 */
export type PublicKeyRing = ReadonlyMap<string, KeyObject>;

/** Monta o conjunto a partir de chaves em PEM, como vem embarcado no artefato. */
export function publicKeyRing(keys: Readonly<Record<string, string>>): PublicKeyRing {
  const ring = new Map<string, KeyObject>();
  for (const [keyId, pem] of Object.entries(keys)) {
    ring.set(keyId, createPublicKey(pem));
  }
  return ring;
}

function toBase64Url(data: Buffer): string {
  return data.toString("base64url");
}

/**
 * Assina um payload de licenca. Usado APENAS pelo processo de emissao do
 * fabricante, nunca pelo artefato entregue ao cliente - a chave privada nao
 * existe do lado do cliente (LICENSING.md 4.4).
 */
export function signLicense(payload: unknown, privateKey: KeyObject, keyId: string): string {
  const comKeyId = { ...(payload as Record<string, unknown>), key_id: keyId };
  const segmento = toBase64Url(Buffer.from(JSON.stringify(comKeyId), "utf8"));
  const assinatura = sign(null, Buffer.from(segmento, "utf8"), privateKey);
  return `${segmento}.${toBase64Url(assinatura)}`;
}

/**
 * Verifica e decodifica um envelope.
 *
 * O `key_id` e lido do payload ANTES da verificacao, para escolher a chave. Isso
 * e seguro e e o que o JWS faz com `kid`: escolher a chave nao concede nada -
 * quem forja precisaria da metade privada dela. Nada do payload e usado como
 * verdade antes da assinatura conferir.
 *
 * Sem `key_id`, ou com um desconhecido, RECUSA. Tentar todas as chaves seria
 * conveniente e erraria na direcao errada: transformaria a rotacao num
 * mecanismo de adivinhacao.
 */
export function verifyLicense(envelope: string, keys: PublicKeyRing): EnvelopeResult {
  const partes = envelope.trim().split(".");
  if (partes.length !== 2 || partes[0]!.length === 0 || partes[1]!.length === 0) {
    return { ok: false, reason: "malformed" };
  }
  const [segmento, assinatura] = partes as [string, string];

  let cru: unknown;
  try {
    cru = JSON.parse(Buffer.from(segmento, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "payload_not_json" };
  }

  const keyId =
    typeof cru === "object" && cru !== null && "key_id" in cru
      ? (cru as { key_id: unknown }).key_id
      : undefined;
  if (typeof keyId !== "string" || keyId.length === 0) {
    return { ok: false, reason: "unknown_key", detail: "licença sem key_id" };
  }

  const chave = keys.get(keyId);
  if (!chave) {
    return { ok: false, reason: "unknown_key", detail: `key_id desconhecido: ${keyId}` };
  }

  let assinaturaOk: boolean;
  try {
    assinaturaOk = verify(
      null,
      Buffer.from(segmento, "utf8"),
      chave,
      Buffer.from(assinatura, "base64url"),
    );
  } catch {
    // Assinatura com tamanho errado faz o `verify` lancar em vez de devolver
    // `false`. E recusa, nao falha do sistema.
    return { ok: false, reason: "bad_signature" };
  }
  if (!assinaturaOk) return { ok: false, reason: "bad_signature" };

  // A partir daqui o conteudo esta autenticado, e so agora vale como verdade.
  const parsed = licenseSchema.safeParse(cru);
  if (!parsed.success) {
    return {
      ok: false,
      reason: "payload_invalid",
      detail: parsed.error.issues
        .map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`)
        .join("; "),
    };
  }

  return { ok: true, license: parsed.data };
}
