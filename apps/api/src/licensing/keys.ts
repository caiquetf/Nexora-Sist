import { publicKeyRing, type PublicKeyRing } from "@nexora/core";
import type { LicenseEnv } from "./license.tokens";

/**
 * Chaves publicas de verificacao de licenca, EMBARCADAS no artefato.
 *
 * A regra absoluta do LICENSING.md 4.4: a chave PRIVADA vive numa maquina
 * offline ou HSM do fabricante e nunca entra no repositorio, na imagem Docker,
 * no CI, em variavel de ambiente de build nem em qualquer artefato entregue. Só
 * a publica aparece aqui - e chave publica e publica: nao ha segredo em versiona-la.
 *
 * Mais de uma, por `key_id`, para que rotacionar a chave de assinatura nao
 * invalide licenca ja emitida nem exija atualizacao simultanea de todos os
 * clientes. Ao rotacionar, ACRESCENTE a nova e mantenha a antiga enquanto
 * houver licenca viva assinada por ela.
 *
 * `nxr-2026-a`: a primeira chave de producao, gerada em 2026-12 no computador
 * do fabricante com `node tools/licensing/gerar-chave.mjs`; a metade privada
 * ficou la. Licenca se emite com `--key-id nxr-2026-a`. Um artefato com este
 * conjunto vazio nao valida licenca nenhuma, e o boot recusa subir.
 */
export const EMBEDDED_LICENSE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  "nxr-2026-a":
    "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA4hHnqoWUXXandUKWuQ+XqfS41/bZovYJpGk1iDVPcKY=\n-----END PUBLIC KEY-----\n",
});

export class LicenseKeyError extends Error {}

/**
 * Monta o conjunto de chaves confiaveis desta instalacao.
 *
 * Em producao: apenas as embarcadas. Fora de producao, `LICENSE_PUBLIC_KEYS`
 * pode acrescentar chaves, o que e o que permite ao teste assinar licencas com
 * um par efemero sem precisar da chave real do fabricante.
 */
export function licenseKeyRing(
  env: LicenseEnv,
  embarcadas: Readonly<Record<string, string>> = EMBEDDED_LICENSE_KEYS,
): PublicKeyRing {
  const producao = env.NODE_ENV === "production";
  const doAmbiente = env.LICENSE_PUBLIC_KEYS;

  if (producao && doAmbiente) {
    // Recusa alto em vez de ignorar em silencio: quem definiu a variavel
    // acreditou que ela valeria, e uma instalacao que confia numa chave que o
    // fabricante nao controla e pior do que uma que nao sobe.
    throw new LicenseKeyError(
      "LICENSE_PUBLIC_KEYS não é aceita em produção: em produção valem apenas as " +
        "chaves embarcadas no artefato (licensing/keys.ts). Remova a variavel.",
    );
  }

  let extras: Record<string, string> = {};
  if (!producao && doAmbiente) {
    try {
      const parsed: unknown = JSON.parse(doAmbiente);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("esperado um objeto");
      }
      extras = parsed as Record<string, string>;
    } catch (error) {
      throw new LicenseKeyError(
        `LICENSE_PUBLIC_KEYS inválida: ${error instanceof Error ? error.message : "erro"}. ` +
          'Esperado JSON no formato { "key_id": "<PEM>" }.',
      );
    }
  }

  const todas = { ...embarcadas, ...extras };

  if (producao && Object.keys(todas).length === 0) {
    throw new LicenseKeyError(
      "Nenhuma chave publica de licenciamento embarcada neste artefato. Sem ela " +
        "nenhuma licença pode ser verificada, e toda instalação ficaria sem licença. " +
        "Preencha EMBEDDED_LICENSE_KEYS em licensing/keys.ts antes de publicar.",
    );
  }

  return publicKeyRing(todas);
}
