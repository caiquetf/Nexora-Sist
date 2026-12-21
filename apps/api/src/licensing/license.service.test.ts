import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { License } from "@nexora/core";
import { EMBEDDED_LICENSE_KEYS, LicenseKeyError, licenseKeyRing } from "./keys";
import { usesDevelopmentLicense } from "./license.service";
import type { LicenseEnv } from "./license.tokens";

const par = generateKeyPairSync("ed25519");
const PEM = par.publicKey.export({ type: "spki", format: "pem" }).toString();

const env = (over: Partial<LicenseEnv> = {}): LicenseEnv => ({
  NODE_ENV: "development",
  LICENSE_HEARTBEAT_MINUTES: 720,
  ...over,
});

/**
 * O conjunto de chaves e a fronteira entre "assinado pelo fabricante" e
 * "assinado por alguem". Estes casos guardam as duas unicas formas de furar
 * isso por configuracao.
 */
describe("chaves de verificacao de licenca", () => {
  it("aceita chaves do ambiente FORA de producao", () => {
    // E o que permite ao teste e ao desenvolvimento assinar licencas com um par
    // efemero, sem a chave real do fabricante - que nao deve existir numa
    // maquina de desenvolvimento.
    const ring = licenseKeyRing(env({ LICENSE_PUBLIC_KEYS: JSON.stringify({ a: PEM }) }));
    expect(ring.has("a")).toBe(true);
  });

  it("RECUSA chaves do ambiente em producao, em vez de ignora-las", () => {
    // Ignorar em silencio seria pior: quem definiu a variavel acreditou que ela
    // valeria. E uma instalacao que confia numa chave que o fabricante nao
    // controla e uma instalacao onde qualquer um emite a propria licenca.
    expect(() =>
      licenseKeyRing(
        env({ NODE_ENV: "production", LICENSE_PUBLIC_KEYS: JSON.stringify({ a: PEM }) }),
      ),
    ).toThrow(LicenseKeyError);
  });

  it("recusa a partida em producao sem NENHUMA chave embarcada", () => {
    // Um artefato sem chave publica nao consegue validar licenca alguma, e toda
    // instalacao ficaria em "sem licenca" sem explicacao. Falhar alto na
    // publicacao e melhor do que descobrir isso no cliente.
    expect(() => licenseKeyRing(env({ NODE_ENV: "production" }), {})).toThrow(/chave publica/i);
  });

  it("a chave de producao embarcada e Ed25519 e sobe em producao", () => {
    // Uma chave colada errada (uma linha a menos, outro algoritmo) so
    // apareceria na loja, com a API recusando subir.
    const ring = licenseKeyRing(env({ NODE_ENV: "production" }));
    expect(ring.has("nxr-2026-a")).toBe(true);
    expect(Object.keys(EMBEDDED_LICENSE_KEYS)).toEqual(["nxr-2026-a"]);
  });

  it("recusa JSON invalido com mensagem util", () => {
    expect(() => licenseKeyRing(env({ LICENSE_PUBLIC_KEYS: "{nao e json" }))).toThrow(
      LicenseKeyError,
    );
    expect(() => licenseKeyRing(env({ LICENSE_PUBLIC_KEYS: "[]" }))).toThrow(/objeto/);
  });
});

describe("permissoes de desenvolvimento", () => {
  // O unico ramo do sistema que concede tudo sem licenca assinada. Se ele
  // alcancasse producao, o licenciamento inteiro deixaria de existir na pratica.
  const licencaQualquer = { license_id: "LIC-1" } as unknown as License;

  it("valem sem licenca fora de producao", () => {
    expect(usesDevelopmentLicense("development", null)).toBe(true);
    expect(usesDevelopmentLicense("test", null)).toBe(true);
  });

  it("NUNCA valem em producao", () => {
    expect(usesDevelopmentLicense("production", null)).toBe(false);
  });

  it("nao se aplicam quando ha licenca, em ambiente nenhum", () => {
    // Havendo licenca, quem decide e ela - inclusive quando esta vencida.
    for (const ambiente of ["development", "test", "production"] as const) {
      expect(usesDevelopmentLicense(ambiente, licencaQualquer)).toBe(false);
    }
  });
});
