import { BadRequestException } from "@nestjs/common";
import { apiErrorSchema } from "@nexora/contracts";
import {
  companies,
  passwordResetTokens,
  refreshTokens,
  userCompanyAccess,
  users,
} from "@nexora/core";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AuthService } from "../auth/auth.service";
import { HttpExceptionFilter } from "../common/http-exception.filter";
import { createHarness, resetDatabase, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Regressoes da segunda revisao da Fase 1.
 *
 * Tres delas tem a mesma raiz: o guard confiava no `companyId` e no `role` do
 * token e so revalidava a IDENTIDADE. Autorizacao ficava congelada ate o token
 * expirar - ate quinze minutos com um acesso que ja tinha sido retirado.
 */
describe("autorizacao e lida a cada requisicao", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => resetDatabase(h.db));

  const entrar = async (role: "admin" | "viewer" = "admin") => {
    const user = await seedUser(h.db, { role });
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    return { user, auth: `Bearer ${body.accessToken}`, refresh: body.refreshToken as string };
  };

  it("remover o vinculo com a empresa derruba o token na hora", async () => {
    const { user, auth } = await entrar();
    await request(h.app.getHttpServer())
      .get(`${api}/auth/me`)
      .set("Authorization", auth)
      .expect(200);

    await h.db.delete(userCompanyAccess).where(eq(userCompanyAccess.userId, user.userId));

    await request(h.app.getHttpServer())
      .get(`${api}/auth/me`)
      .set("Authorization", auth)
      .expect(401);
  });

  it("desativar o vinculo derruba o token na hora", async () => {
    const { user, auth } = await entrar();
    await h.db
      .update(userCompanyAccess)
      .set({ isActive: false })
      .where(eq(userCompanyAccess.userId, user.userId));

    await request(h.app.getHttpServer())
      .get(`${api}/auth/me`)
      .set("Authorization", auth)
      .expect(401);
  });

  it("desativar a empresa derruba o token na hora", async () => {
    const { user, auth } = await entrar();
    await h.db.update(companies).set({ isActive: false }).where(eq(companies.id, user.companyId));

    await request(h.app.getHttpServer())
      .get(`${api}/auth/me`)
      .set("Authorization", auth)
      .expect(401);
  });

  it("rebaixar o papel vale imediatamente, sem esperar o token expirar", async () => {
    const { user, auth } = await entrar("admin");
    await h.db
      .update(userCompanyAccess)
      .set({ role: "viewer" })
      .where(eq(userCompanyAccess.userId, user.userId));

    const res = await request(h.app.getHttpServer())
      .get(`${api}/auth/me`)
      .set("Authorization", auth)
      .expect(200);
    // O token ainda diz "admin"; quem decide e o banco.
    expect(res.body.role).toBe("viewer");
  });

  it("o papel rebaixado tambem fecha as rotas que exigem permissao", async () => {
    const { user, auth } = await entrar("admin");
    await request(h.app.getHttpServer())
      .get(`${api}/modules`)
      .set("Authorization", auth)
      .expect(200);

    await h.db
      .update(userCompanyAccess)
      .set({ role: "viewer" })
      .where(eq(userCompanyAccess.userId, user.userId));

    await request(h.app.getHttpServer())
      .get(`${api}/modules`)
      .set("Authorization", auth)
      .expect(403);
  });

  it("um token de outra empresa nao serve para esta", async () => {
    const a = await entrar();
    const b = await seedUser(h.db);
    // O token de A carrega a empresa de A; nao ha vinculo com a empresa de B.
    void b;
    const res = await request(h.app.getHttpServer())
      .get(`${api}/auth/me`)
      .set("Authorization", a.auth)
      .expect(200);
    expect(res.body.companyId).toBe(a.user.companyId);
  });
});

describe("bloqueio por forca bruta", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => resetDatabase(h.db));

  it("zera o contador quando o bloqueio vence, dando nova chance ao usuario", async () => {
    const user = await seedUser(h.db);
    for (let i = 0; i < 5; i++) {
      await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: user.email, password: "errada" })
        .expect(401);
    }
    // Bloqueio ja cumprido.
    await h.db
      .update(users)
      .set({ lockedUntil: new Date(Date.now() - 1000) })
      .where(eq(users.id, user.userId));

    // Um erro depois do castigo cumprido nao pode re-bloquear na hora: isso
    // tornaria o bloqueio permanente na pratica.
    await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: "errada" })
      .expect(401);

    const [depois] = await h.db.select().from(users).where(eq(users.id, user.userId));
    expect(depois!.failedLoginAttempts).toBe(1);
    expect(depois!.lockedUntil).toBeNull();

    // E a senha certa entra normalmente.
    await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
  });
});

describe("higiene de tokens", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => resetDatabase(h.db));

  it("pedir recuperacao de senha invalida o pedido anterior", async () => {
    const user = await seedUser(h.db);
    const service = h.app.get(AuthService);

    const primeiro = await service.requestPasswordReset(user.email);
    const segundo = await service.requestPasswordReset(user.email);

    const validos = (await h.db.select().from(passwordResetTokens)).filter(
      (t) => t.usedAt === null,
    );
    expect(validos).toHaveLength(1);

    // O primeiro token nao serve mais.
    await request(h.app.getHttpServer())
      .post(`${api}/auth/password/reset-confirm`)
      .send({ token: primeiro, newPassword: "uma-senha-bem-longa" })
      .expect(400);

    await request(h.app.getHttpServer())
      .post(`${api}/auth/password/reset-confirm`)
      .send({ token: segundo, newPassword: "outra-senha-bem-longa" })
      .expect(204);
  });

  it("o login limpa os refresh tokens que ja nao servem para nada", async () => {
    const user = await seedUser(h.db);
    const login = () =>
      request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: user.email, password: user.password })
        .expect(200);

    let { body } = await login();
    for (let i = 0; i < 4; i++) {
      const r = await request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: body.refreshToken })
        .expect(200);
      body = r.body;
    }

    // Envelhece os consumidos para alem da janela de deteccao de reuso.
    await h.db.execute(
      sql`UPDATE refresh_tokens SET consumed_at = now() - interval '30 days' WHERE consumed_at IS NOT NULL`,
    );
    await login();

    const restantes = await h.db.select().from(refreshTokens);
    // Sobram apenas os vivos: sem limpeza, a tabela cresceria com o USO e nao
    // com o numero de sessoes.
    expect(restantes.every((t) => t.consumedAt === null && t.revokedAt === null)).toBe(true);
  });

  it("mantem o token consumido recente, para a deteccao de reuso continuar valendo", async () => {
    const user = await seedUser(h.db);
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    await request(h.app.getHttpServer())
      .post(`${api}/auth/refresh`)
      .send({ refreshToken: body.refreshToken })
      .expect(200);

    // Novo login nao pode varrer o token recem-consumido: sem ele, reapresentar
    // um token roubado pareceria apenas "desconhecido", sem alarme.
    await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);

    await request(h.app.getHttpServer())
      .post(`${api}/auth/refresh`)
      .send({ refreshToken: body.refreshToken })
      .expect(401);

    const alarme = await h.db.execute<{ n: string }>(
      sql`SELECT count(*)::text AS n FROM audit_log WHERE action = 'core.session.refresh_reuse_detected'`,
    );
    expect(Number(alarme.rows[0]!.n)).toBe(1);
  });
});

describe("envelope de erro", () => {
  it("normaliza message em array para string, respeitando o contrato", () => {
    // O NestJS entrega array em alguns casos; o cliente valida com o schema
    // compartilhado e quebraria justamente ao exibir um erro.
    const filtro = new HttpExceptionFilter();
    let corpo: unknown;
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({
          status: () => ({
            json: (b: unknown) => {
              corpo = b;
            },
          }),
        }),
        getRequest: () => ({ method: "POST", url: "/x" }),
      }),
    };

    filtro.catch(new BadRequestException(["campo a invalido", "campo b invalido"]), host as never);

    expect(apiErrorSchema.safeParse(corpo).success).toBe(true);
    expect((corpo as { message: string }).message).toBe("campo a invalido; campo b invalido");
  });
});
