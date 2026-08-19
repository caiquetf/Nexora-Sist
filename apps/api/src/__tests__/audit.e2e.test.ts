import { generateKeyPairSync } from "node:crypto";
import { auditLog, signLicense } from "@nexora/core";
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";
const par = generateKeyPairSync("ed25519");
const KEY_ID = "teste-audit";
const PUBLIC_KEYS = JSON.stringify({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

describe("trilha de auditoria", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness({ publicKeys: PUBLIC_KEYS });
  });
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  async function entrar(role: "owner" | "admin" | "manager" | "viewer" = "admin") {
    const user = await seedUser(h.db, { role });
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    return { user, auth: `Bearer ${body.accessToken}` };
  }

  const consultar = (auth: string, query = "") =>
    request(h.app.getHttpServer()).get(`${api}/audit${query}`).set("Authorization", auth);

  describe("consulta", () => {
    it("traz os eventos da empresa, do mais recente para o mais antigo", async () => {
      const { auth } = await entrar();
      // O proprio login ja gravou `core.user.login`.
      const res = await consultar(auth).expect(200);
      expect(res.body.total).toBeGreaterThan(0);
      expect(res.body.items[0].action).toBe("core.user.login");
      expect(res.body.items[0].userEmail).toBeTypeOf("string");
    });

    it("filtra por PREFIXO da acao", async () => {
      // `core.user` traz `core.user.create` e `core.user.login` - e como alguem
      // investiga "o que andou acontecendo com usuarios".
      const { auth } = await entrar();
      await request(h.app.getHttpServer())
        .post(`${api}/users`)
        .set("Authorization", auth)
        .send({
          email: "auditada@exemplo.com.br",
          name: "Auditada",
          password: "uma-senha-bem-longa",
          role: "operator",
        })
        .expect(201);

      const res = await consultar(auth, "?action=core.user").expect(200);
      const acoes = res.body.items.map((i: { action: string }) => i.action);
      expect(acoes).toContain("core.user.create");
      expect(acoes).toContain("core.user.login");

      const criacao = await consultar(auth, "?action=core.user.create").expect(200);
      expect(criacao.body.total).toBe(1);
    });

    it("filtra por periodo, e recusa periodo invertido", async () => {
      const { auth } = await entrar();
      const futuro = new Date(Date.now() + 86_400_000).toISOString();
      const vazio = await consultar(auth, `?from=${futuro}`).expect(200);
      expect(vazio.body.total).toBe(0);

      const res = await consultar(auth, `?from=${futuro}&to=2020-01-01T00:00:00Z`).expect(400);
      expect(res.body.details.map((d: { field: string }) => d.field)).toContain("from");
    });

    it("mostra o evento cujo ator foi o SISTEMA, sem usuario", async () => {
      // `leftJoin`: um `innerJoin` esconderia justamente esses.
      const { auth, user } = await entrar();
      await h.db.insert(auditLog).values({
        companyId: user.companyId,
        action: "core.routine.cleanup",
        entityType: "system",
      });

      const res = await consultar(auth, "?action=core.routine").expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0].userId).toBeNull();
      expect(res.body.items[0].userEmail).toBeNull();
    });

    it("pagina", async () => {
      const { auth, user } = await entrar();
      for (let i = 0; i < 5; i++) {
        await h.db
          .insert(auditLog)
          .values({ companyId: user.companyId, action: `core.teste.${i}` });
      }
      const res = await consultar(auth, "?pageSize=2&page=2").expect(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.page).toBe(2);
      expect(res.body.total).toBeGreaterThanOrEqual(6);
    });
  });

  describe("isolamento, sem segunda barreira", () => {
    // `audit_log` fica fora da RLS porque registra login falho, que por
    // definicao nao tem empresa resolvida.
    it("nao mostra evento de OUTRA empresa", async () => {
      const a = await entrar();
      const b = await entrar();
      await h.db.insert(auditLog).values({
        companyId: b.user.companyId,
        action: "core.segredo.da.outra",
      });

      const res = await consultar(a.auth, "?action=core.segredo").expect(200);
      expect(res.body.total).toBe(0);
    });

    it("NUNCA mostra evento sem empresa - sao as tentativas de login que falharam", async () => {
      // Entregar essa lista a um inquilino mostraria a ele tentativas de acesso
      // as contas de outra empresa da instalacao.
      const { auth } = await entrar();
      await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: "ninguem@exemplo.com.br", password: "chute-qualquer" })
        .expect(401);

      // O evento existe no banco, sem empresa: e um login que falhou antes de
      // saber a qual empresa a tentativa pertenceria.
      const semEmpresa = await h.db.execute<{ n: string }>(
        sql`SELECT count(*)::text AS n FROM audit_log WHERE company_id IS NULL AND outcome = 'failure'`,
      );
      expect(Number(semEmpresa.rows[0]!.n)).toBeGreaterThan(0);

      // E nao aparece para o inquilino, nem quando ele filtra exatamente por ele.
      const res = await consultar(auth, "?outcome=failure&pageSize=200").expect(200);
      expect(res.body.total).toBe(0);
    });
  });

  describe("exportacao", () => {
    it("devolve CSV com cabecalho e as linhas da empresa", async () => {
      const { auth } = await entrar();
      const res = await request(h.app.getHttpServer())
        .get(`${api}/audit/export`)
        .set("Authorization", auth)
        .expect(200);

      expect(res.headers["content-type"]).toContain("text/csv");
      expect(res.headers["content-disposition"]).toContain("auditoria.csv");
      const linhas = res.text.trim().split("\n");
      expect(linhas[0]).toBe(
        "occurred_at,action,entity_type,entity_id,outcome,user_email,ip_address,before,after",
      );
      expect(linhas.length).toBeGreaterThan(1);
    });

    it("neutraliza INJECAO DE FORMULA", async () => {
      // Uma celula iniciada por `=` e executada como formula ao abrir no Excel
      // ou LibreOffice, e o conteudo vem de campos que um usuario preencheu. A
      // trilha e exatamente o arquivo que alguem abre com privilegio.
      const { auth, user } = await entrar();
      await h.db.insert(auditLog).values({
        companyId: user.companyId,
        action: "core.teste.formula",
        entityType: "=1+1",
        entityId: '=HYPERLINK("http://malicioso","clique")',
      });

      const res = await request(h.app.getHttpServer())
        .get(`${api}/audit/export?action=core.teste.formula`)
        .set("Authorization", auth)
        .expect(200);

      expect(res.text).not.toMatch(/,=1\+1,/);
      expect(res.text).toContain("'=1+1");
      expect(res.text).toContain("'=HYPERLINK");
    });

    it("escapa virgula e aspas, para as colunas nao deslocarem", async () => {
      const { auth, user } = await entrar();
      await h.db.insert(auditLog).values({
        companyId: user.companyId,
        action: "core.teste.virgula",
        entityType: 'com, virgula e "aspas"',
      });

      const res = await request(h.app.getHttpServer())
        .get(`${api}/audit/export?action=core.teste.virgula`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.text).toContain('"com, virgula e ""aspas"""');
    });

    it("exporta mesmo com a licenca em SOMENTE LEITURA", async () => {
      // LICENSING.md 6.3 regra 2: exportacao completa e backup sempre funcionam.
      const { auth } = await entrar("owner");
      const vencida = signLicense(
        {
          license_id: "LIC-AUD",
          installation_id: h.license.code,
          customer: { name: "C", document: "1" },
          billing_model: "subscription",
          edition: "professional",
          modules: [],
          limits: { users: null, companies: null, branches: null },
          features: {},
          engine: "*",
          issued_at: "2020-01-01T00:00:00Z",
          valid_until: "2020-01-01T00:00:00Z",
          grace_days: 30,
        },
        par.privateKey,
        KEY_ID,
      );
      await request(h.app.getHttpServer())
        .post(`${api}/license/apply`)
        .set("Authorization", auth)
        .send({ license: vencida })
        .expect(200);

      const estado = await request(h.app.getHttpServer())
        .get(`${api}/license`)
        .set("Authorization", auth)
        .expect(200);
      expect(estado.body.capabilities.state).toBe("read_only");

      await request(h.app.getHttpServer())
        .get(`${api}/audit/export`)
        .set("Authorization", auth)
        .expect(200);
    });
  });

  describe("permissao", () => {
    it("viewer nao consulta a trilha; manager consulta", async () => {
      const espectador = await entrar("viewer");
      await consultar(espectador.auth).expect(403);

      const gestor = await entrar("manager");
      await consultar(gestor.auth).expect(200);
    });
  });
});
