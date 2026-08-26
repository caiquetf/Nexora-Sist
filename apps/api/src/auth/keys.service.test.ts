import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeysService } from "./keys.service";

/**
 * O par de chaves na PARTIDA.
 *
 * O caso que motivou este arquivo: `.env.example` define
 * `JWT_PRIVATE_KEY_PATH`, mas o arquivo so existe depois de rodar o gerador.
 * Quem seguia o README ao pe da letra (`cp .env.example .env`) via a API morrer
 * no boot com um `ENOENT` cru - enquanto o comentario do proprio servico
 * prometia que desenvolvimento sem chave gera um par efemero. O comentario
 * dizia a verdade so para a variavel AUSENTE, e nao para a variavel apontando
 * para arquivo inexistente, que e o caso que o produto entregava.
 */
describe("chaves de assinatura na partida", () => {
  const originais = { ...process.env };
  let pasta: string;

  beforeEach(() => {
    pasta = mkdtempSync(join(tmpdir(), "nexora-chaves-"));
  });

  afterEach(() => {
    process.env = { ...originais };
    rmSync(pasta, { recursive: true, force: true });
  });

  /**
   * `loadEnv` valida o ambiente INTEIRO, entao os obrigatorios entram tambem.
   *
   * Sem eles o servico falharia por DATABASE_URL ausente, e o teste passaria a
   * verificar a validacao de ambiente em vez das chaves - verde pelo motivo
   * errado, que e a pior especie de verde.
   */
  function comAmbiente(env: Record<string, string | undefined>): void {
    process.env.DATABASE_URL = "postgresql://app:senha@localhost:5432/nexora";
    for (const [chave, valor] of Object.entries(env)) {
      if (valor === undefined) delete process.env[chave];
      else process.env[chave] = valor;
    }
  }

  it("usa o par do disco quando ele existe", async () => {
    const par = await KeysService.generatePem();
    const privado = join(pasta, "jwt-private.pem");
    const publico = join(pasta, "jwt-public.pem");
    writeFileSync(privado, par.privateKey);
    writeFileSync(publico, par.publicKey);

    comAmbiente({
      NODE_ENV: "development",
      JWT_PRIVATE_KEY_PATH: privado,
      JWT_PUBLIC_KEY_PATH: publico,
    });

    const servico = new KeysService();
    await servico.onModuleInit();
    expect(servico.privateKey).toBeTruthy();
    expect(servico.publicKey).toBeTruthy();
  });

  it("em desenvolvimento, caminho configurado mas arquivo AUSENTE cai no par efemero", async () => {
    // Este e o caminho do README. Antes da correcao, aqui a API morria.
    comAmbiente({
      NODE_ENV: "development",
      JWT_PRIVATE_KEY_PATH: join(pasta, "nao-existe-private.pem"),
      JWT_PUBLIC_KEY_PATH: join(pasta, "nao-existe-public.pem"),
    });

    const servico = new KeysService();
    await expect(servico.onModuleInit()).resolves.toBeUndefined();
    expect(servico.privateKey).toBeTruthy();
  });

  it("sem variavel nenhuma, tambem gera par efemero", async () => {
    comAmbiente({
      NODE_ENV: "development",
      JWT_PRIVATE_KEY_PATH: undefined,
      JWT_PUBLIC_KEY_PATH: undefined,
    });

    const servico = new KeysService();
    await servico.onModuleInit();
    expect(servico.privateKey).toBeTruthy();
  });

  it("em PRODUCAO, arquivo ausente derruba a partida - e diz qual arquivo e como gerar", async () => {
    // Degradar para chave efemera em producao deslogaria todo mundo a cada
    // restart, e ninguem descobriria o porque. O que muda e a MENSAGEM.
    const caminho = join(pasta, "nao-existe-private.pem");
    comAmbiente({
      NODE_ENV: "production",
      JWT_PRIVATE_KEY_PATH: caminho,
      JWT_PUBLIC_KEY_PATH: join(pasta, "nao-existe-public.pem"),
    });

    const servico = new KeysService();
    await expect(servico.onModuleInit()).rejects.toThrow(/generate-keys/);
    await expect(servico.onModuleInit()).rejects.toThrow(caminho);
  });

  it("em producao SEM variavel, tambem derruba a partida", async () => {
    comAmbiente({
      NODE_ENV: "production",
      JWT_PRIVATE_KEY_PATH: undefined,
      JWT_PUBLIC_KEY_PATH: undefined,
    });

    const servico = new KeysService();
    await expect(servico.onModuleInit()).rejects.toThrow(/obrigatórios em produção/);
  });
});
