import {
  auditLog,
  branches,
  hashToken,
  refreshTokens,
  userBranchAccess,
  userCompanyAccess,
  users,
  withTenantTransaction,
} from "@nexora/core";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sanitizeTraceId } from "../common/request-logger.middleware";
import { loadEnv } from "../config/env";
import { createHarness, resetDatabase, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Regressoes da revisao de codigo da Fase 2.
 *
 * Cada caso aqui reproduz um defeito encontrado por leitura, com o cenario que o
 * fazia aparecer. Tres deles - filial, renovacao e bloqueio - so surgem sob
 * CONCORRENCIA ou com mais de uma empresa em cena, que e justamente o que uma
 * suite de caminho unico nao alcanca.
 */
describe("regressoes da revisao de codigo", () => {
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

  /** Filial criada pelo papel dono, dentro do escopo - `branches` tem RLS. */
  async function criarFilial(companyId: string, code: string): Promise<string> {
    return withTenantTransaction(h.db, companyId, async (tx) => {
      const [filial] = await tx
        .insert(branches)
        .values({ companyId, code, name: `Filial ${code}` })
        .returning();
      return filial!.id;
    });
  }

  describe("vinculo de filial e por empresa", () => {
    it("um vinculo na empresa A nao apaga as filiais da empresa B", async () => {
      // O defeito: `branchesFor` cruzava o vinculo apenas com o usuario, sem a
      // empresa. Como "nenhum vinculo" significa "acesso a todas as filiais",
      // um unico vinculo em QUALQUER empresa fazia o codigo concluir que o
      // acesso era restrito em TODAS - e o conjunto restrito, cruzado com as
      // filiais da empresa atual, era vazio. Resultado: o usuario perdia toda
      // filial na empresa B por ter um vinculo na empresa A, e o guard passava
      // a negar qualquer filial que ele escolhesse.
      const naA = await seedUser(h.db);
      const naB = await seedUser(h.db);
      await h.db
        .insert(userCompanyAccess)
        .values({ userId: naA.userId, companyId: naB.companyId, role: "admin" });

      const filialA = await criarFilial(naA.companyId, "A1");
      await criarFilial(naB.companyId, "B1");
      await h.db.insert(userBranchAccess).values({ userId: naA.userId, branchId: filialA });

      const entrada = await login(naA.email, naA.password, naB.companyId).expect(200);
      const eu = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", `Bearer ${entrada.body.accessToken}`)
        .expect(200);

      expect(eu.body.branches.map((b: { code: string }) => b.code)).toEqual(["B1"]);
    });

    it("o vinculo continua restringindo dentro da propria empresa", async () => {
      // O contraponto: a correcao nao pode ter afrouxado a regra.
      const user = await seedUser(h.db);
      const permitida = await criarFilial(user.companyId, "001");
      await criarFilial(user.companyId, "002");
      await h.db.insert(userBranchAccess).values({ userId: user.userId, branchId: permitida });

      const entrada = await login(user.email, user.password).expect(200);
      const eu = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", `Bearer ${entrada.body.accessToken}`)
        .expect(200);

      expect(eu.body.branches.map((b: { code: string }) => b.code)).toEqual(["001"]);
    });
  });

  /**
   * Uma transacao mantida ABERTA pelo teste, segurando a linha travada.
   *
   * E o que torna estes dois casos deterministicos em vez de depender de sorte
   * de escalonamento: `Promise.all` de duas requisicoes nao reproduz nada aqui,
   * porque o custo do Argon2 espalha as chegadas e as duas acabam serializando
   * por acidente. Com a linha travada, a requisicao sob teste PRECISA esperar, e
   * o que ela ve ao acordar e exatamente o que distingue o codigo correto do
   * defeituoso.
   */
  type Tx = Parameters<Parameters<typeof h.db.transaction>[0]>[0];

  function segurarLinha(trabalho: (tx: Tx) => Promise<void>): {
    pronta: Promise<void>;
    /**
     * Confirma a transacao. O trabalho final, se houver, roda DENTRO dela - por
     * fora ele esperaria pela trava que a propria transacao segura, e as duas
     * pontas ficariam presas uma na outra.
     */
    liberar: (final?: (tx: Tx) => Promise<void>) => Promise<void>;
  } {
    let abrirPortao!: () => void;
    let depois: ((tx: Tx) => Promise<void>) | undefined;
    const portao = new Promise<void>((r) => (abrirPortao = r));
    let sinalizarPronta!: () => void;
    const pronta = new Promise<void>((r) => (sinalizarPronta = r));

    const transacao = h.db.transaction(async (tx) => {
      await trabalho(tx);
      sinalizarPronta();
      await portao;
      if (depois) await depois(tx);
    });

    return {
      pronta,
      liberar: async (final) => {
        depois = final;
        abrirPortao();
        await transacao;
      },
    };
  }

  const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

  describe("renovacao concorrente do mesmo refresh token", () => {
    it("ve o token ja consumido por outra transacao e derruba a familia", async () => {
      // O defeito: a leitura do refresh token nao travava a linha. Cenario, com
      // a ordem forcada:
      //
      //   1. outra transacao consome o token e ainda NAO confirmou;
      //   2. a renovacao le a linha. Sem `FOR UPDATE` ela le a versao ANTIGA -
      //      `consumed_at` nulo - e conclui que o token esta livre;
      //   3. a outra transacao confirma;
      //   4. a renovacao grava `consumed_at` por cima e devolve 200.
      //
      // Ou seja: um token roubado rendia sessao viva, sem alarme de reuso e sem
      // derrubar a familia - exatamente o ataque que a deteccao existe para
      // pegar. Com `FOR UPDATE` o passo 2 espera pelo passo 3, e a renovacao
      // acorda vendo o token consumido: 401 e familia revogada.
      const user = await seedUser(h.db);
      const entrada = await login(user.email, user.password).expect(200);
      const token: string = entrada.body.refreshToken;
      const hash = hashToken(token);

      const trava = segurarLinha(async (tx) => {
        await tx.execute(
          sql`UPDATE refresh_tokens SET consumed_at = now() WHERE token_hash = ${hash}`,
        );
      });
      await trava.pronta;

      const renovacao = request(h.app.getHttpServer())
        .post(`${api}/auth/refresh`)
        .send({ refreshToken: token })
        .then((r) => r.status);

      // Tempo de sobra para a renovacao chegar a leitura e ficar presa nela.
      await esperar(400);
      await trava.liberar();

      expect(await renovacao).toBe(401);

      // Reuso detectado: a familia inteira cai, e a trilha registra o incidente.
      const alarmes = await h.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "core.session.refresh_reuse_detected"));
      expect(alarmes).toHaveLength(1);
    });
  });

  describe("contador de tentativas erradas", () => {
    it("nao perde tentativas gravadas por outra transacao", async () => {
      // O defeito: o contador era lido em JavaScript e regravado. Duas
      // tentativas erradas concorrentes leem o mesmo valor e gravam o mesmo
      // valor+1 - a segunda apaga a primeira, o contador nao anda e o bloqueio
      // nunca chega. Basta paralelizar as tentativas para anular a protecao
      // contra forca bruta.
      //
      // A ordem e forcada: a linha do usuario fica travada, outra transacao leva
      // o contador a `max - 1` e confirma, e so entao a tentativa errada
      // escreve. Somando em SQL, ela ve `max - 1` e fecha a conta; somando em
      // JavaScript, ela grava o `1` que calculou com o valor velho.
      const user = await seedUser(h.db);
      const max = loadEnv().LOGIN_MAX_ATTEMPTS;

      const trava = segurarLinha(async (tx) => {
        await tx.execute(sql`SELECT 1 FROM users WHERE id = ${user.userId} FOR UPDATE`);
      });
      await trava.pronta;

      const tentativa = login(user.email, "senha-errada-mesmo").then((r) => r.status);

      await esperar(600);
      await trava.liberar(async (tx) => {
        await tx
          .update(users)
          .set({ failedLoginAttempts: max - 1 })
          .where(eq(users.id, user.userId));
      });

      expect(await tentativa).toBe(401);

      const [linha] = await h.db.select().from(users).where(eq(users.id, user.userId));
      expect(linha!.failedLoginAttempts).toBe(max);
      expect(linha!.lockedUntil).not.toBeNull();

      // E o bloqueio vale: a senha CERTA tambem e recusada enquanto durar.
      await login(user.email, user.password).expect(401);
    });
  });

  describe("identificador de rastreio vindo do cliente", () => {
    it("aceita um identificador com formato plausivel e o devolve", async () => {
      const res = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .set("x-trace-id", "0198c0de-cafe-7000-8000-abcdefabcdef")
        .send({ email: "x", password: "" })
        .expect(400);

      expect(res.headers["x-trace-id"]).toBe("0198c0de-cafe-7000-8000-abcdefabcdef");
      expect(res.body.traceId).toBe("0198c0de-cafe-7000-8000-abcdefabcdef");
    });

    it("descarta um identificador gigante e gera um proprio", async () => {
      // Sem limite de tamanho, um cabecalho de kilobytes entrava em CADA linha
      // do log da instalacao; repetido, enche o disco do servidor do cliente.
      const gigante = "a".repeat(5000);
      const res = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .set("x-trace-id", gigante)
        .send({ email: "x", password: "" })
        .expect(400);

      expect(res.headers["x-trace-id"]).not.toBe(gigante);
      expect(res.body.traceId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("descarta caracteres fora do formato", async () => {
      const res = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .set("x-trace-id", "trace com espaco; e ponto-e-virgula")
        .send({ email: "x", password: "" })
        .expect(400);

      expect(res.body.traceId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("recusa quebra de linha e cabecalho repetido, na propria validacao", () => {
      // CR ou LF nao chegam pelo supertest - o cliente HTTP tambem os recusa -
      // entao o caso e verificado na funcao. `setHeader` LANCA diante deles
      // (ERR_INVALID_CHAR): um `\r\n` no cabecalho virava um 500 produzido pelo
      // proprio cliente.
      expect(sanitizeTraceId("abc12345\r\nX-Injetado: 1")).toBeNull();
      expect(sanitizeTraceId("abc12345\n")).toBeNull();
      // Cabecalho repetido chega como lista; nenhum valor e mais confiavel que
      // o outro, entao nenhum e aproveitado.
      expect(sanitizeTraceId(["abc12345", "def67890"])).toBeNull();
      expect(sanitizeTraceId(undefined)).toBeNull();
      expect(sanitizeTraceId("curto")).toBeNull();
      expect(sanitizeTraceId("0198c0de-cafe-7000")).toBe("0198c0de-cafe-7000");
    });
  });

  describe("cabecalhos de seguranca da resposta", () => {
    it("proibe embutir a aplicacao em iframe, inclusive na propria origem", async () => {
      // SECURITY.md 4 especifica DENY, e o padrao do helmet e SAMEORIGIN. Sem
      // este caso, a configuracao vivia so em `main.ts` - fora do alcance da
      // suite, que montava a aplicacao por conta propria.
      const res = await request(h.app.getHttpServer()).get(`${api}/health`);
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
    });
  });
});

/**
 * O IP do cliente atras de proxy reverso.
 *
 * Arranjo proprio porque `TRUST_PROXY_HOPS` e lido na montagem da aplicacao.
 */
describe("IP do cliente atras do proxy reverso", () => {
  const clienteReal = "203.0.113.7";

  it("sem TRUST_PROXY_HOPS, o X-Forwarded-For e IGNORADO", async () => {
    // O padrao e nao confiar: `X-Forwarded-For` e cabecalho de cliente, e numa
    // instalacao exposta direto qualquer um poderia escolher o proprio IP para
    // escapar do limitador e sujar a auditoria.
    const h = await createHarness({ trustProxyHops: 0 });
    try {
      await resetDatabase(h.db);
      const user = await seedUser(h.db);
      await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .set("X-Forwarded-For", clienteReal)
        .send({ email: user.email, password: user.password })
        .expect(200);

      const [token] = await h.db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, user.userId));
      expect(token!.createdIp).not.toBe(clienteReal);
    } finally {
      await h.close();
    }
  });

  it("com um salto, registra o IP do cliente e nao o do Nginx", async () => {
    // O defeito: o `trust proxy` nunca foi habilitado, embora a topologia de
    // producao ponha o Nginx na frente. `request.ip` era o endereco do proxy
    // para TODO mundo - o limite por IP virava um balde unico de 10/min para a
    // instalacao inteira, e cada `created_ip` da auditoria guardava o proxy.
    const h = await createHarness({ trustProxyHops: 1 });
    try {
      await resetDatabase(h.db);
      const user = await seedUser(h.db);
      await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .set("X-Forwarded-For", clienteReal)
        .send({ email: user.email, password: user.password })
        .expect(200);

      const [token] = await h.db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.userId, user.userId));
      expect(token!.createdIp).toBe(clienteReal);
    } finally {
      await h.close();
    }
  });
});
