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
 * chave utilizavel, gera um par efemero em memoria e avisa: e conveniente para
 * rodar local e inutil como brecha, porque o par morre com o processo - todo
 * mundo e deslogado a cada restart, o que torna impossivel usar isso em
 * producao sem perceber.
 *
 * "Sem chave utilizavel" cobre DOIS casos, e nao um: a variavel ausente e a
 * variavel apontando para arquivo que nao existe. So o primeiro era tratado, e
 * o segundo e justamente o que o `.env.example` produzia - ele define o
 * caminho, entao quem seguia o README ao pe da letra (`cp .env.example .env`)
 * via a API morrer no boot com um `ENOENT` cru, sem uma linha dizendo o que
 * fazer. O comentario acima prometia o contrario desde sempre.
 */
@Injectable()
export class KeysService implements OnModuleInit {
  private readonly logger = new Logger(KeysService.name);
  private privateKeyValue?: SigningKey;
  private publicKeyValue?: SigningKey;

  async onModuleInit(): Promise<void> {
    const env = loadEnv();

    const producao = env.NODE_ENV === "production";
    const caminhos =
      env.JWT_PRIVATE_KEY_PATH && env.JWT_PUBLIC_KEY_PATH
        ? { privado: env.JWT_PRIVATE_KEY_PATH, publico: env.JWT_PUBLIC_KEY_PATH }
        : null;

    if (caminhos) {
      const par = await this.lerDoDisco(caminhos.privado, caminhos.publico, producao);
      if (par) {
        this.privateKeyValue = par.privateKey;
        this.publicKeyValue = par.publicKey;
        return;
      }
      // Fora de producao, arquivo ausente cai no par efemero abaixo - com o
      // aviso que a leitura ja registrou dizendo qual arquivo faltou.
    }

    if (producao) {
      throw new Error(
        "JWT_PRIVATE_KEY_PATH e JWT_PUBLIC_KEY_PATH são obrigatórios em produção. " +
          "Gere o par com `node scripts/generate-keys.mjs ./secrets`.",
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

  /**
   * Le o par do disco. `null` quando o arquivo nao existe FORA de producao.
   *
   * Em producao a ausencia continua sendo falha de partida - e tem de ser: uma
   * instalacao que degradasse para chave efemera deslogaria todo mundo a cada
   * restart e ninguem descobriria o porque. O que muda e a MENSAGEM: nomeia o
   * arquivo e o comando que o gera, em vez de um `ENOENT` com pilha de Node.
   */
  private async lerDoDisco(
    caminhoPrivado: string,
    caminhoPublico: string,
    producao: boolean,
  ): Promise<{ privateKey: SigningKey; publicKey: SigningKey } | null> {
    try {
      const [privatePem, publicPem] = await Promise.all([
        readFile(caminhoPrivado, "utf8"),
        readFile(caminhoPublico, "utf8"),
      ]);
      return {
        privateKey: (await importPKCS8(privatePem, ALG)) as SigningKey,
        publicKey: (await importSPKI(publicPem, ALG)) as SigningKey,
      };
    } catch (erro) {
      if ((erro as { code?: string } | null)?.code !== "ENOENT") throw erro;

      const frase =
        `Par de chaves nao encontrado em "${caminhoPrivado}" e "${caminhoPublico}". ` +
        "Gere com `node scripts/generate-keys.mjs ./secrets`.";
      if (producao) throw new Error(frase);

      this.logger.warn(frase);
      return null;
    }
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
