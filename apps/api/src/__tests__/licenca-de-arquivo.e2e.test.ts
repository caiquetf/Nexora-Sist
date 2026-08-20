import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, createPool, signLicense } from "@nexora/core";
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { ADMIN_DATABASE_URL, createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";
const par = generateKeyPairSync("ed25519");
const KEY_ID = "teste-arquivo";
const PUBLIC_KEYS = JSON.stringify({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

/**
 * Adocao da licenca a partir de `LICENSE_FILE_PATH`.
 *
 * Arquivo proprio, e nao mais um `describe` no teste de licenciamento: cada
 * caso aqui precisa subir a aplicacao com um arquivo JA no lugar, porque a
 * adocao acontece na PARTIDA. Um segundo harness dentro do arquivo de
 * licenciamento mexia no ambiente compartilhado e derrubava os vizinhos - o
 * tipo de acoplamento que aparece como treze testes vermelhos sem relacao
 * aparente com a mudanca.
 */
describe("licenca vinda do arquivo", () => {
  let h: Harness | null = null;

  afterEach(async () => {
    await h?.close();
    h = null;
  });

  /**
   * Instalacao sem licenca no banco.
   *
   * Sem isto o teste passa sem testar nada: `initialize` so consulta o arquivo
   * quando NAO ha licenca gravada, e o banco de teste e compartilhado - uma
   * licenca deixada por outro arquivo de teste fazia `adoptFromFile` nem ser
   * chamado. O caso continuava verde com a conferencia removida, que foi como
   * o problema apareceu.
   */
  async function semLicencaGravada(): Promise<void> {
    const pool = createPool(ADMIN_DATABASE_URL, 1);
    try {
      await createDatabase(pool).execute(sql`DELETE FROM installation`);
    } finally {
      await pool.end();
    }
  }

  /** Sobe a aplicacao com um arquivo de licenca ja no lugar. */
  async function comArquivo(payload: Record<string, unknown>): Promise<Harness> {
    await semLicencaGravada();
    const pasta = await mkdtemp(join(tmpdir(), "nexora-licenca-"));
    const caminho = join(pasta, "instance.nexora-license");
    // A instalacao ainda nao existe: o codigo so nasce na partida. Por isso o
    // caso do arquivo VALIDO nao cabe aqui - ele exigiria conhecer o codigo
    // antes de a aplicacao subir.
    await writeFile(caminho, signLicense(payload, par.privateKey, KEY_ID));
    h = await createHarness({ publicKeys: PUBLIC_KEYS, licenseFilePath: caminho });
    return h;
  }

  async function entrar(harness: Harness): Promise<string> {
    const user = await seedUser(harness.db, { role: "owner" });
    const { body } = await request(harness.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    return `Bearer ${body.accessToken}`;
  }

  it("recusa envelope emitido para OUTRA instalacao", async () => {
    const harness = await comArquivo({
      license_id: "LIC-DE-OUTRO-CLIENTE",
      installation_id: "NXR-0000-0000-0000",
      customer: { name: "Outro Cliente", document: "1" },
      billing_model: "subscription",
      edition: "enterprise",
      modules: ["registry", "sales", "inventory"],
      limits: { users: null, companies: null, branches: null },
      features: {},
      engine: "*",
      issued_at: "2026-01-01T00:00:00Z",
      valid_until: "2099-12-31T23:59:59Z",
      grace_days: 30,
    });

    const { body } = await request(harness.app.getHttpServer())
      .get(`${api}/license`)
      .set("Authorization", await entrar(harness))
      .expect(200);

    // Assinatura valida diz apenas que o fabricante emitiu aquele envelope, e
    // nao que ele pertence a ESTA instalacao. Sem a conferencia, uma licenca de
    // outro cliente copiada para o caminho do arquivo seria adotada E GRAVADA -
    // e esta, de brinde, e Enterprise sem limite nenhum.
    expect(body.license).toBeNull();
    // O `state` nao serve de prova aqui: fora de producao e sem licenca,
    // `usesDevelopmentLicense` libera tudo e o estado e `active` de qualquer
    // forma. O que discrimina e a licenca NAO ter sido adotada.
    expect(JSON.stringify(body)).not.toContain("LIC-DE-OUTRO-CLIENTE");
  });

  it("recusa envelope assinado por outra chave", async () => {
    const outro = generateKeyPairSync("ed25519");
    const pasta = await mkdtemp(join(tmpdir(), "nexora-licenca-"));
    const caminho = join(pasta, "instance.nexora-license");
    await semLicencaGravada();
    await writeFile(
      caminho,
      signLicense(
        {
          license_id: "LIC-FORJADA",
          installation_id: "NXR-0000-0000-0000",
          customer: { name: "Falsificador", document: "1" },
          billing_model: "perpetual",
          edition: "enterprise",
          modules: [],
          limits: { users: null, companies: null, branches: null },
          features: {},
          engine: "*",
          issued_at: "2026-01-01T00:00:00Z",
          perpetual_since: "2026-01-01T00:00:00Z",
          maintenance_until: "2099-12-31T23:59:59Z",
        },
        outro.privateKey,
        KEY_ID,
      ),
    );
    h = await createHarness({ publicKeys: PUBLIC_KEYS, licenseFilePath: caminho });

    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/license`)
      .set("Authorization", await entrar(h))
      .expect(200);
    expect(body.license).toBeNull();
  });

  it("arquivo ausente nao derruba a partida", async () => {
    // O caso normal de uma instalacao recem-criada.
    await semLicencaGravada();
    h = await createHarness({
      publicKeys: PUBLIC_KEYS,
      licenseFilePath: join(tmpdir(), "nexora-nao-existe", "instance.nexora-license"),
    });

    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/license`)
      .set("Authorization", await entrar(h))
      .expect(200);
    expect(body.license).toBeNull();
    expect(body.installationCode).toMatch(/^NXR-/);
  });
});
