import { readFile } from "node:fs/promises";
import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import type { SigningKey } from "@nexora/core";
import { exportPKCS8, exportSPKI, generateKeyPair, importPKCS8, importSPKI } from "jose";
import { loadEnv } from "../config/env";

const ALG = "EdDSA";

/**
 * Guarda o par de chaves que assina e verifica os tokens de acesso.
 *
 * A chave privada vem de arquivo apontado por variavel de ambiente e NUNCA do
 * repositorio, da imagem ou do CI (LICENSING.md 4.4). Em desenvolvimento, sem
 * arquivo configurado, gera um par efemero em memoria e avisa: e conveniente
 * para rodar local e inutil como brecha, porque o par morre com o processo -
 * todo mundo e deslogado a cada restart, o que torna impossivel usar isso em
 * producao sem perceber.
 */
@Injectable()
export class KeysService implements OnModuleInit {
  private readonly logger = new Logger(KeysService.name);
  private privateKeyValue?: SigningKey;
  private publicKeyValue?: SigningKey;

  async onModuleInit(): Promise<void> {
    const env = loadEnv();

    if (env.JWT_PRIVATE_KEY_PATH && env.JWT_PUBLIC_KEY_PATH) {
      const [privatePem, publicPem] = await Promise.all([
        readFile(env.JWT_PRIVATE_KEY_PATH, "utf8"),
        readFile(env.JWT_PUBLIC_KEY_PATH, "utf8"),
      ]);
      this.privateKeyValue = (await importPKCS8(privatePem, ALG)) as SigningKey;
      this.publicKeyValue = (await importSPKI(publicPem, ALG)) as SigningKey;
      return;
    }

    if (env.NODE_ENV === "production") {
      throw new Error(
        "JWT_PRIVATE_KEY_PATH e JWT_PUBLIC_KEY_PATH são obrigatórios em produção. " +
          "Gere o par com `node scripts/generate-keys.mjs`.",
      );
    }

    const pair = await generateKeyPair(ALG, { crv: "Ed25519", extractable: true });
    this.privateKeyValue = pair.privateKey as SigningKey;
    this.publicKeyValue = pair.publicKey as SigningKey;
    this.logger.warn(
      "Par de chaves EFEMERO gerado em memoria (sem JWT_PRIVATE_KEY_PATH). " +
        "Todo token perde a validade ao reiniciar o processo. Apenas para desenvolvimento.",
    );
  }

  get privateKey(): SigningKey {
    if (!this.privateKeyValue) throw new Error("Chaves ainda não inicializadas.");
    return this.privateKeyValue;
  }

  get publicKey(): SigningKey {
    if (!this.publicKeyValue) throw new Error("Chaves ainda não inicializadas.");
    return this.publicKeyValue;
  }

  /** Usado pelos testes e pelo gerador de chaves. */
  static async generatePem(): Promise<{ privateKey: string; publicKey: string }> {
    const pair = await generateKeyPair(ALG, { crv: "Ed25519", extractable: true });
    return {
      privateKey: await exportPKCS8(pair.privateKey),
      publicKey: await exportSPKI(pair.publicKey),
    };
  }
}
