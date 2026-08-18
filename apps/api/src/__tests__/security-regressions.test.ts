import { settings, userCompanyAccess, users, withTenantTransaction } from "@nexora/core";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, resetDatabase, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Regressoes de tres defeitos encontrados na revisao da Fase 1.
 *
 * Os tres tinham a mesma caracteristica: passavam despercebidos porque a suite
 * rodava como superusuario, que ignora Row Level Security, ou porque o teste
 * cobria a peca isolada e nao o caminho inteiro. Estes casos exercitam o
 * caminho completo, com o papel restrito.
 */
describe("regressoes de seguranca", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => resetDatabase(h.db));

  const login = (email: string, password: string, companyId?: string) =>
    request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send(companyId ? { email, password, companyId } : { email, password });

  describe("o refresh nao troca a empresa nem o papel", () => {
    it("devolve o usuario a MESMA empresa em que ele entrou", async () => {
      const user = await seedUser(h.db); // empresa A, papel admin
      const outra = await seedUser(h.db); // empresa B
      await h.db
        .insert(userCompanyAccess)
        .values({ userId: user.userId, companyId: outra.companyId, role: "viewer" });

      const entrada = await login(user.email, user.password, outra.companyId).expect(200);
      const renovado = await request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: entrada.body.refreshToken })
        .expect(200);

      const depois = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", `Bearer ${renovado.body.accessToken}`)
        .expect(200);

      // Antes da correcao: voltava na empresa A como admin, sem nenhuma acao do
      // usuario - uma escalacao de privilegio silenciosa a cada renovacao.
      expect(depois.body.companyId).toBe(outra.companyId);
      expect(depois.body.role).toBe("viewer");
    });

    it("encerra a sessao quando o acesso aquela empresa e removido", async () => {
      const user = await seedUser(h.db);
      const entrada = await login(user.email, user.password).expect(200);

      await h.db.execute(sql`DELETE FROM user_company_access WHERE user_id = ${user.userId}`);

      await request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: entrada.body.refreshToken })
        .expect(401);
    });

    it("aplica o rebaixamento de papel na renovacao", async () => {
      const user = await seedUser(h.db, { role: "admin" });
      const entrada = await login(user.email, user.password).expect(200);

      await h.db.execute(
        sql`UPDATE user_company_access SET role = 'viewer' WHERE user_id = ${user.userId}`,
      );

      const renovado = await request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: entrada.body.refreshToken })
        .expect(200);
      const depois = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", `Bearer ${renovado.body.accessToken}`)
        .expect(200);

      expect(depois.body.role).toBe("viewer");
    });
  });

  describe("as concessoes de permissao sao visiveis sob RLS", () => {
    it("le a concessao da empresa com o papel restrito da aplicacao", async () => {
      const user = await seedUser(h.db, { role: "viewer" });
      await h.db.insert(settings).values({
        companyId: user.companyId,
        key: "core.role_grants",
        value: JSON.stringify({ "core.user.view": ["viewer"] }),
      });

      // A aplicacao le por uma conexao sujeita a RLS. Antes da correcao, a
      // leitura acontecia fora de qualquer escopo, a policy escondia a linha da
      // empresa, e TODA empresa caia calada no padrao do registro - ignorando a
      // configuracao do cliente. So acontecia em producao.
      const grants = await withTenantTransaction(h.appDb, user.companyId, async (tx) => {
        const rows = await tx.select().from(settings);
        return rows;
      });

      expect(grants).toHaveLength(1);
      expect(grants[0]!.key).toBe("core.role_grants");
    });
  });

  describe("um inquilino nao grava configuracao de nivel sistema", () => {
    it("recusa insercao com company_id nulo", async () => {
      const user = await seedUser(h.db);

      // Configuracao de nivel sistema vale para TODAS as empresas da
      // instalacao. Le-la e o comportamento desejado; grava-la e privilegio do
      // instalador, que atua pelo papel dono.
      await expect(
        withTenantTransaction(h.appDb, user.companyId, (tx) =>
          tx.execute(sql`
            INSERT INTO settings (id, key, value, company_id)
            VALUES (gen_random_uuid(), 'core.role_grants', '{"core.permission.manage":["viewer"]}', NULL)
          `),
        ),
      ).rejects.toThrow();
    });

    it("continua enxergando a configuracao de nivel sistema gravada pelo instalador", async () => {
      const user = await seedUser(h.db);
      // O papel dono (instalador) grava o nivel sistema.
      await h.db.execute(sql`
        INSERT INTO settings (id, key, value, company_id)
        VALUES (gen_random_uuid(), 'core.locale', '"pt-BR"', NULL)
      `);

      const visiveis = await withTenantTransaction(h.appDb, user.companyId, (tx) =>
        tx.select().from(settings),
      );
      expect(visiveis.map((s) => s.key)).toContain("core.locale");
    });
  });
});

/**
 * Regressoes de dois defeitos de qualidade encontrados na mesma revisao.
 */
describe("regressoes de qualidade", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => resetDatabase(h.db));

  it("o envelope de erro entrega os campos invalidos ao cliente", async () => {
    const res = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: "nao-e-email", password: "" })
      .expect(400);

    // Antes da correcao vinha `details: []`: o filtro remontava o corpo e
    // descartava o que o pipe de validacao tinha nomeado, entao o formulario
    // nao sabia qual campo destacar.
    expect(res.body.code).toBe("VALIDATION_FAILED");
    expect(res.body.details.length).toBeGreaterThan(0);
    expect(res.body.details.map((d: { field: string }) => d.field)).toContain("email");
    expect(res.body.traceId).toBeTypeOf("string");
  });

  it("preserva o traceId mesmo quando quem lanca monta o proprio envelope", async () => {
    const res = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: "x", password: "" })
      .expect(400);
    expect(res.body.traceId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("mantem updated_at e carimba updated_by a cada alteracao", async () => {
    const user = await seedUser(h.db);
    const antes = (await h.db.select().from(users).where(eq(users.id, user.userId)))[0]!;
    expect(antes.updatedBy).toBeNull();

    await new Promise((r) => setTimeout(r, 10));
    await withTenantTransaction(
      h.appDb,
      user.companyId,
      (tx) => tx.update(users).set({ name: "Nome Alterado" }).where(eq(users.id, user.userId)),
      user.userId,
    );

    const depois = (await h.db.select().from(users).where(eq(users.id, user.userId)))[0]!;
    // Antes da correcao a coluna ficava congelada na criacao - existia,
    // documentada, e mentia.
    expect(depois.updatedAt.getTime()).toBeGreaterThan(antes.updatedAt.getTime());
    expect(depois.updatedBy).toBe(user.userId);
  });

  it("deixa updated_by nulo quando quem escreveu foi o sistema, sem usuario", async () => {
    const user = await seedUser(h.db);
    await withTenantTransaction(h.appDb, user.companyId, (tx) =>
      tx.update(users).set({ name: "Rotina" }).where(eq(users.id, user.userId)),
    );
    const depois = (await h.db.select().from(users).where(eq(users.id, user.userId)))[0]!;
    expect(depois.updatedBy).toBeNull();
    expect(depois.name).toBe("Rotina");
  });
});
