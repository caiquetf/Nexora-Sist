import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ensureInstallation,
  isInstallationCode,
  licenseApplications,
  readInstallation,
  storeLicense,
} from "../licensing/index.js";
import type { Database } from "../persistence/db.js";
import { adminDatabase, appDatabase, closeTestDatabases, truncateAll } from "./support.js";

describe("identidade da instalacao", () => {
  let admin: Database;
  let app: Database;

  beforeAll(async () => {
    admin = await adminDatabase();
    app = await appDatabase();
  });
  afterAll(closeTestDatabases);
  beforeEach(() => truncateAll(admin));

  it("cria a identidade na primeira execucao e a reusa depois", async () => {
    const primeira = await ensureInstallation(admin);
    expect(isInstallationCode(primeira.code)).toBe(true);

    const segunda = await ensureInstallation(admin);
    expect(segunda.id).toBe(primeira.id);
    expect(segunda.code).toBe(primeira.code);
  });

  it("duas partidas SIMULTANEAS produzem uma identidade so", async () => {
    // Duas instancias da API subindo juntas encontrariam a tabela vazia e cada
    // uma geraria um codigo. A instalacao nasceria com duas identidades, das
    // quais so uma casaria com a licenca que o cliente recebeu.
    const resultados = await Promise.all([
      ensureInstallation(admin),
      ensureInstallation(admin),
      ensureInstallation(admin),
    ]);
    const codigos = new Set(resultados.map((r) => r.code));
    expect(codigos.size).toBe(1);

    const { rows } = await admin.execute<{ n: string }>(
      sql`SELECT count(*)::text AS n FROM installation`,
    );
    expect(rows[0]!.n).toBe("1");
  });

  it("o BANCO recusa uma segunda linha, nao apenas o codigo", async () => {
    // A garantia nao pode depender de todo INSERT futuro lembrar de conferir.
    await ensureInstallation(admin);
    await expect(
      admin.execute(
        sql`INSERT INTO installation (id, code) VALUES (gen_random_uuid(), 'NXR-AAAA-BBBB-CCCC')`,
      ),
    ).rejects.toThrow();
  });

  it("o papel restrito da aplicacao consegue ler a identidade", async () => {
    // Sem escopo de empresa publicado - e o caso da partida, antes de existir
    // requisicao. Se esta leitura dependesse de escopo, a API nao subiria.
    const criada = await ensureInstallation(admin);
    const lida = await readInstallation(app);
    expect(lida?.code).toBe(criada.code);
  });

  it("aplicar licenca grava o envelope e registra no historico", async () => {
    await ensureInstallation(admin);
    await storeLicense(admin, {
      envelope: "payload.assinatura",
      licenseId: "LIC-2026-000173",
      source: "file",
    });

    const identidade = await readInstallation(admin);
    expect(identidade?.licenseEnvelope).toBe("payload.assinatura");
    expect(identidade?.licenseAppliedAt).toBeInstanceOf(Date);

    const historico = await licenseApplications(admin);
    expect(historico).toHaveLength(1);
    expect(historico[0]!.licenseId).toBe("LIC-2026-000173");
    expect(historico[0]!.source).toBe("file");
  });

  it("substituir a licenca PRESERVA o registro da anterior", async () => {
    // Numa disputa comercial a pergunta e sempre qual licenca estava valendo e
    // desde quando. Sobrescrever apagaria justamente a evidencia.
    await ensureInstallation(admin);
    await storeLicense(admin, { envelope: "a.a", licenseId: "LIC-1", source: "file" });
    await storeLicense(admin, { envelope: "b.b", licenseId: "LIC-2", source: "api" });

    const historico = await licenseApplications(admin);
    expect(historico.map((h) => h.licenseId)).toEqual(["LIC-2", "LIC-1"]);
    expect((await readInstallation(admin))?.licenseEnvelope).toBe("b.b");
  });

  it("recusa origem fora do conjunto conhecido", async () => {
    await ensureInstallation(admin);
    await expect(
      admin.execute(sql`
        INSERT INTO license_history (id, license_id, envelope, source)
        VALUES (gen_random_uuid(), 'LIC-3', 'c.c', 'inventada')
      `),
    ).rejects.toThrow();
  });
});
