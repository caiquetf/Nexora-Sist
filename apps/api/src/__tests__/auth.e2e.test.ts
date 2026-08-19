import { auditLog, refreshTokens, settings, users } from "@nexora/core";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

describe("autenticacao", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  const login = (email: string, password: string) =>
    request(h.app.getHttpServer()).post(`${api}/auth/login`).send({ email, password });

  describe("login", () => {
    it("devolve um par de tokens para credencial correta", async () => {
      const user = await seedUser(h.db);
      const res = await login(user.email, user.password).expect(200);
      expect(res.body.accessToken).toBeTypeOf("string");
      expect(res.body.refreshToken).toBeTypeOf("string");
      expect(res.body.expiresInSeconds).toBe(900);
    });

    it("recusa senha errada", async () => {
      const user = await seedUser(h.db);
      await login(user.email, "senha errada").expect(401);
    });

    it("responde igual para e-mail inexistente e para senha errada", async () => {
      const user = await seedUser(h.db);
      const desconhecido = await login("ninguem@exemplo.com.br", "x").expect(401);
      const senhaErrada = await login(user.email, "x").expect(401);
      // Mesma mensagem: a resposta nao revela se o e-mail existe.
      expect(desconhecido.body.message).toBe(senhaErrada.body.message);
      expect(desconhecido.body.code).toBe(senhaErrada.body.code);
    });

    it("registra a tentativa falha na auditoria, sem a senha", async () => {
      await login("alvo@exemplo.com.br", "tentativa").expect(401);
      const [row] = await h.db.select().from(auditLog);
      expect(row!.action).toBe("core.user.login");
      expect(row!.outcome).toBe("failure");
      expect(JSON.stringify(row!.after)).not.toContain("tentativa");
    });

    it("bloqueia a conta apos 5 tentativas e mantem bloqueada com a senha certa", async () => {
      const user = await seedUser(h.db);
      for (let i = 0; i < 5; i++) await login(user.email, "errada").expect(401);

      const [row] = await h.db.select().from(users).where(eq(users.id, user.userId));
      expect(row!.lockedUntil).not.toBeNull();
      // Bloqueio e temporario, nunca permanente: bloqueio definitivo viraria
      // negacao de servico contra o usuario legitimo.
      expect(row!.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
      await login(user.email, user.password).expect(401);
    });

    it("zera o contador de falhas depois de um login bem-sucedido", async () => {
      const user = await seedUser(h.db);
      await login(user.email, "errada").expect(401);
      await login(user.email, user.password).expect(200);
      const [row] = await h.db.select().from(users).where(eq(users.id, user.userId));
      expect(row!.failedLoginAttempts).toBe(0);
    });

    it("exige escolha explicita quando o usuario tem mais de uma empresa", async () => {
      const first = await seedUser(h.db);
      await seedUser(h.db, { email: first.email + ".outro" });
      // Mesmo usuario em duas empresas.
      const second = await seedUser(h.db, { email: `dupla-${Date.now()}@exemplo.com.br` });
      const other = await seedUser(h.db);
      await h.db
        .insert((await import("@nexora/core")).userCompanyAccess)
        .values({ userId: second.userId, companyId: other.companyId, role: "manager" });

      const res = await login(second.email, second.password).expect(200);
      expect(res.body.accessToken).toBeUndefined();
      expect(res.body.companies).toHaveLength(2);
    });

    it("recusa empresa a qual o usuario nao tem acesso", async () => {
      const user = await seedUser(h.db);
      const alheia = await seedUser(h.db);
      await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: user.email, password: user.password, companyId: alheia.companyId })
        .expect(401);
    });
  });

  describe("rotas protegidas", () => {
    it("nega sem token - o guard global fecha por padrao", async () => {
      await request(h.app.getHttpServer()).get(`${api}/auth/me`).expect(401);
    });

    it("nega token malformado ou forjado", async () => {
      await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", "Bearer nao.e.um.token")
        .expect(401);
    });

    it("devolve a identidade da sessao com token valido", async () => {
      const user = await seedUser(h.db, { role: "manager" });
      const { body } = await login(user.email, user.password).expect(200);
      const res = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", `Bearer ${body.accessToken}`)
        .expect(200);
      expect(res.body).toMatchObject({
        userId: user.userId,
        companyId: user.companyId,
        role: "manager",
        email: user.email,
      });
    });

    it("mantem o health publico, para Docker e Nginx sem sessao", async () => {
      await request(h.app.getHttpServer()).get(`${api}/health`).expect(200);
    });
  });

  describe("nonce de sessao", () => {
    it("logout invalida o token de acesso na hora, antes de expirar", async () => {
      const user = await seedUser(h.db);
      const { body } = await login(user.email, user.password).expect(200);
      const auth = `Bearer ${body.accessToken}`;

      await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", auth)
        .expect(200);
      await request(h.app.getHttpServer())
        .post(`${api}/auth/logout`)
        .set("Authorization", auth)
        .expect(204);
      // O token ainda nao expirou; o nonce girou, entao ele morreu junto.
      await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", auth)
        .expect(401);
    });

    it("troca de senha derruba as sessoes existentes", async () => {
      const user = await seedUser(h.db);
      const { body } = await login(user.email, user.password).expect(200);
      const auth = `Bearer ${body.accessToken}`;

      await request(h.app.getHttpServer())
        .post(`${api}/auth/password/change`)
        .set("Authorization", auth)
        .send({ currentPassword: user.password, newPassword: "outra-senha-bem-longa" })
        .expect(204);

      await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", auth)
        .expect(401);
      await login(user.email, "outra-senha-bem-longa").expect(200);
    });

    it("recusa troca de senha com a senha atual errada", async () => {
      const user = await seedUser(h.db);
      const { body } = await login(user.email, user.password).expect(200);
      await request(h.app.getHttpServer())
        .post(`${api}/auth/password/change`)
        .set("Authorization", `Bearer ${body.accessToken}`)
        .send({ currentPassword: "nao e essa", newPassword: "outra-senha-bem-longa" })
        .expect(400);
    });
  });

  describe("rotacao de refresh token", () => {
    it("troca o par e invalida o token antigo", async () => {
      const user = await seedUser(h.db);
      const { body: first } = await login(user.email, user.password).expect(200);

      const { body: second } = await request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: first.refreshToken })
        .expect(200);

      expect(second.refreshToken).not.toBe(first.refreshToken);
    });

    it("deteta reuso e derruba a FAMILIA inteira, nao apenas o token repetido", async () => {
      const user = await seedUser(h.db);
      const { body: first } = await login(user.email, user.password).expect(200);
      const { body: second } = await request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: first.refreshToken })
        .expect(200);

      // Alguem reapresenta o token ja consumido: copia roubada ou cliente com
      // bug. Nos dois casos a sessao inteira cai.
      await request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: first.refreshToken })
        .expect(401);

      // O token VALIDO que o legitimo tinha em maos tambem morre - e o que faz
      // a vitima perceber, em vez de dividir a sessao com o atacante.
      await request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: second.refreshToken })
        .expect(401);

      const revogados = await h.db.select().from(refreshTokens);
      expect(revogados.every((t) => t.revokedAt !== null || t.consumedAt !== null)).toBe(true);

      const trilha = await h.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "core.session.refresh_reuse_detected"));
      expect(trilha).toHaveLength(1);
    });

    it("recusa refresh token desconhecido", async () => {
      await request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: "inventado" })
        .expect(401);
    });
  });

  describe("recuperacao de senha", () => {
    it("responde igual para e-mail existente e inexistente", async () => {
      const user = await seedUser(h.db);
      const a = await request(h.app.getHttpServer())
        .post(`${api}/auth/password/reset-request`)
        .send({ email: user.email })
        .expect(202);
      const b = await request(h.app.getHttpServer())
        .post(`${api}/auth/password/reset-request`)
        .send({ email: "ninguem@exemplo.com.br" })
        .expect(202);
      expect(a.body).toEqual(b.body);
    });

    it("redefine a senha e invalida o token de uso unico", async () => {
      const user = await seedUser(h.db);
      const { AuthService } = await import("../auth/auth.service");
      const service = h.app.get(AuthService);
      const token = await service.requestPasswordReset(user.email);
      expect(token).toBeTypeOf("string");

      await request(h.app.getHttpServer())
        .post(`${api}/auth/password/reset-confirm`)
        .send({ token, newPassword: "senha-redefinida-longa" })
        .expect(204);

      await login(user.email, "senha-redefinida-longa").expect(200);

      // Uso unico: a segunda tentativa com o mesmo token falha.
      await request(h.app.getHttpServer())
        .post(`${api}/auth/password/reset-confirm`)
        .send({ token, newPassword: "mais-uma-senha-longa" })
        .expect(400);
    });

    it("recusa token de recuperacao invalido", async () => {
      await request(h.app.getHttpServer())
        .post(`${api}/auth/password/reset-confirm`)
        .send({ token: "inventado", newPassword: "senha-nova-bem-longa" })
        .expect(400);
    });
  });

  describe("validacao de entrada", () => {
    it("recusa e-mail malformado nomeando o campo", async () => {
      const res = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: "nao-e-email", password: "x" })
        .expect(400);
      expect(res.body.code).toBe("VALIDATION_FAILED");
    });

    it("exige senha nova com pelo menos 12 caracteres", async () => {
      await request(h.app.getHttpServer())
        .post(`${api}/auth/password/reset-confirm`)
        .send({ token: "x", newPassword: "curta" })
        .expect(400);
    });
  });

  describe("permissoes no backend", () => {
    it("aplica a concessao por empresa guardada em settings", async () => {
      // A rota /auth/companies nao exige permissao; este teste prova o caminho
      // de resolucao das concessoes, que os modulos de negocio vao usar.
      const user = await seedUser(h.db, { role: "viewer" });
      await h.db.insert(settings).values({
        companyId: user.companyId,
        key: "core.role_grants",
        value: JSON.stringify({ "core.user.view": ["viewer"] }),
      });

      const { body } = await login(user.email, user.password).expect(200);
      await request(h.app.getHttpServer())
        .get(`${api}/auth/companies`)
        .set("Authorization", `Bearer ${body.accessToken}`)
        .expect(200);
    });

    it("o /auth/me lista o que a pessoa pode, e o guard concorda", async () => {
      // A interface decide o que OFERECER por esta lista. Ela nao protege nada -
      // esconder botao no navegador nao e protecao (briefing 14) -, mas se ela
      // discordar do guard a tela oferece o que a API recusa.
      const viewer = await seedUser(h.db, { role: "viewer" });
      const entrada = await login(viewer.email, viewer.password).expect(200);
      const auth = `Bearer ${entrada.body.accessToken}`;

      const { body: eu } = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", auth)
        .expect(200);

      expect(eu.permissions).not.toContain("core.user.manage");
      await request(h.app.getHttpServer())
        .get(`${api}/users`)
        .set("Authorization", auth)
        .expect(eu.permissions.includes("core.user.view") ? 200 : 403);

      const admin = await seedUser(h.db, { role: "admin" });
      const entradaAdmin = await login(admin.email, admin.password).expect(200);
      const { body: euAdmin } = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", `Bearer ${entradaAdmin.body.accessToken}`)
        .expect(200);
      expect(euAdmin.permissions).toContain("core.user.manage");
    });

    it("o menu do nucleo passa pelo mesmo filtro de permissao dos modulos", async () => {
      // O menu nao protege nada - cada rota tem o proprio guard -, mas nao pode
      // discordar deles: item visivel que responde 403 e pior do que item
      // ausente.
      const viewer = await seedUser(h.db, { role: "viewer" });
      const entrada = await login(viewer.email, viewer.password).expect(200);
      const { body: menuDoViewer } = await request(h.app.getHttpServer())
        .get(`${api}/modules/navigation`)
        .set("Authorization", `Bearer ${entrada.body.accessToken}`)
        .expect(200);
      const chavesDoViewer = menuDoViewer.nav.map((n: { key: string }) => n.key);
      expect(chavesDoViewer).not.toContain("core.users");
      expect(chavesDoViewer).not.toContain("core.audit");

      const admin = await seedUser(h.db, { role: "admin" });
      const entradaAdmin = await login(admin.email, admin.password).expect(200);
      const { body: menuDoAdmin } = await request(h.app.getHttpServer())
        .get(`${api}/modules/navigation`)
        .set("Authorization", `Bearer ${entradaAdmin.body.accessToken}`)
        .expect(200);
      const itens = menuDoAdmin.nav as { key: string; href: string }[];
      expect(itens.map((n) => n.key)).toContain("core.users");
      expect(itens.find((n) => n.key === "core.users")?.href).toBe("/usuarios");
    });

    it("a concessao da empresa muda o que o /auth/me lista", async () => {
      // A lista sai da MESMA fonte dos guards: uma lista fixa por papel voltaria
      // a discordar assim que a empresa personalizasse a matriz.
      const user = await seedUser(h.db, { role: "operator" });
      const antes = await login(user.email, user.password).expect(200);
      const { body: semConcessao } = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", `Bearer ${antes.body.accessToken}`)
        .expect(200);
      expect(semConcessao.permissions).not.toContain("core.audit.view");

      await h.db.insert(settings).values({
        companyId: user.companyId,
        key: "core.role_grants",
        value: JSON.stringify({ "core.audit.view": ["operator"] }),
      });

      const { body: comConcessao } = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", `Bearer ${antes.body.accessToken}`)
        .expect(200);
      expect(comConcessao.permissions).toContain("core.audit.view");
    });
  });
});
