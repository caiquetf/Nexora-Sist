import { generateKeyPairSync } from "node:crypto";
import { auditLog, settings, signLicense } from "@nexora/core";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";
const par = generateKeyPairSync("ed25519");
const KEY_ID = "teste-perm";
const PUBLIC_KEYS = JSON.stringify({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

describe("matriz de permissoes", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness({ publicKeys: PUBLIC_KEYS });
  });
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  async function entrar(role: "owner" | "admin" | "manager" | "viewer" = "owner") {
    const user = await seedUser(h.db, { role });
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    return { user, auth: `Bearer ${body.accessToken}` };
  }

  const ler = (auth: string) =>
    request(h.app.getHttpServer()).get(`${api}/permissions`).set("Authorization", auth);

  const gravar = (auth: string, grants: Record<string, string[]>) =>
    request(h.app.getHttpServer())
      .put(`${api}/permissions`)
      .set("Authorization", auth)
      .send({ grants });

  describe("leitura", () => {
    it("traz o catalogo com papeis efetivos, padrao e piso", async () => {
      const { auth } = await entrar();
      const res = await ler(auth).expect(200);

      const porChave = Object.fromEntries(res.body.entries.map((e: { key: string }) => [e.key, e]));
      expect(porChave["core.user.view"].defaultRoles).toEqual(["manager", "admin", "owner"]);
      expect(porChave["core.user.view"].customized).toBe(false);
      expect(porChave["core.company.manage"].floorRole).toBe("admin");
      expect(porChave["core.permission.manage"].grantable).toBe(false);
      expect(res.body.roles).toEqual(["viewer", "operator", "manager", "admin", "owner"]);
    });

    it("um manager le a matriz: responder 'por que fulano nao consegue' e diagnostico", async () => {
      const { auth } = await entrar("manager");
      await ler(auth).expect(200);
    });

    it("um viewer nao le", async () => {
      const { auth } = await entrar("viewer");
      await ler(auth).expect(403);
    });
  });

  describe("gravacao", () => {
    it("concede a um papel mais baixo e o efeito vale na requisicao seguinte", async () => {
      // Sem cache entre as duas chamadas: a matriz e lida do banco a cada
      // requisicao, entao o efeito nao espera token novo nem restart.
      const dono = await entrar();
      const espectador = await entrar("viewer");
      // O viewer esta em OUTRA empresa; traz ele para a do dono seria ruido.
      // Aqui basta provar o efeito na propria empresa do dono.
      void espectador;

      await gravar(dono.auth, {
        "core.user.view": ["viewer", "operator", "manager", "admin", "owner"],
      }).expect(200);

      const res = await ler(dono.auth).expect(200);
      const entrada = res.body.entries.find((e: { key: string }) => e.key === "core.user.view");
      expect(entrada.roles).toContain("viewer");
      expect(entrada.customized).toBe(true);
    });

    it("um papel realmente ganha acesso a rota que antes negava", async () => {
      // A prova que interessa: nao basta a matriz mudar, o guard precisa mudar
      // junto - sao o mesmo conjunto de concessoes.
      const dono = await entrar();
      const operador = await seedUser(h.db, {
        role: "operator",
        companyId: dono.user.companyId,
      });
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: operador.email, password: operador.password })
        .expect(200);
      const authOperador = `Bearer ${body.accessToken}`;

      // `core.user.view` vale a partir de manager por padrao.
      await request(h.app.getHttpServer())
        .get(`${api}/users`)
        .set("Authorization", authOperador)
        .expect(403);

      await gravar(dono.auth, {
        "core.user.view": ["operator", "manager", "admin", "owner"],
      }).expect(200);

      await request(h.app.getHttpServer())
        .get(`${api}/users`)
        .set("Authorization", authOperador)
        .expect(200);
    });

    it("substitui a matriz INTEIRA: chave ausente volta ao padrao", async () => {
      const { auth } = await entrar();
      await gravar(auth, {
        "core.user.view": ["viewer", "operator", "manager", "admin", "owner"],
        "core.audit.view": ["operator", "manager", "admin", "owner"],
      }).expect(200);

      await gravar(auth, { "core.audit.view": ["operator", "manager", "admin", "owner"] }).expect(
        200,
      );

      const res = await ler(auth).expect(200);
      const user = res.body.entries.find((e: { key: string }) => e.key === "core.user.view");
      expect(user.customized).toBe(false);
      expect(user.roles).toEqual(["manager", "admin", "owner"]);
    });

    it("grava no escopo da EMPRESA, com filial e usuario nulos", async () => {
      // Uma preferencia de escopo pessoal sob a mesma chave nao pode virar a
      // politica da empresa - foi um achado da revisao da Fase 2.
      const { auth, user } = await entrar();
      await gravar(auth, { "core.audit.view": ["admin", "owner"] }).expect(200);

      const linhas = await h.db
        .select()
        .from(settings)
        .where(eq(settings.companyId, user.companyId));
      expect(linhas).toHaveLength(1);
      expect(linhas[0]!.branchId).toBeNull();
      expect(linhas[0]!.userId).toBeNull();
    });

    it("registra a alteracao na auditoria, com antes e depois", async () => {
      const { auth } = await entrar();
      await gravar(auth, { "core.audit.view": ["admin", "owner"] }).expect(200);

      const [evento] = await h.db
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "core.permission.update"));
      expect(evento!.before).toEqual({});
      expect(evento!.after).toEqual({ "core.audit.view": ["admin", "owner"] });
    });
  });

  describe("invariantes do catalogo, aplicados na ESCRITA", () => {
    it("recusa chave que nao existe no catalogo", async () => {
      // O catalogo e fechado. Uma chave inventada gravada aqui seria lixo - ou
      // pior, uma chave que um modulo futuro passaria a reconhecer com um valor
      // que ninguem decidiu.
      const { auth } = await entrar();
      const res = await gravar(auth, { "vendas.inventada.chave": ["owner"] }).expect(400);
      expect(res.body.message).toContain("não existe no catálogo");
    });

    it("recusa conceder permissao FIXA", async () => {
      // Sao as que guardam a propria matriz: torna-las concediveis deixaria um
      // owner revogar de si mesmo a capacidade de corrigir qualquer concessao.
      const { auth } = await entrar();
      const res = await gravar(auth, { "core.permission.manage": ["admin", "owner"] }).expect(400);
      expect(res.body.message).toContain("e fixa");
    });

    it("recusa papel abaixo do piso, em vez de grava-lo em silencio", async () => {
      // A leitura ja descarta o que esta abaixo do piso, por seguranca. Gravar
      // em silencio algo diferente do pedido faria a tela mostrar o que o
      // administrador nao escolheu.
      const { auth } = await entrar();
      const res = await gravar(auth, { "core.company.manage": ["viewer", "owner"] }).expect(400);
      expect(res.body.message).toContain("o mínimo é admin");
    });

    it("uma matriz invalida nao grava NADA", async () => {
      // Recusa antes de escrever: gravar a parte valida deixaria a empresa com
      // metade da politica que o administrador pediu, sem ele saber qual metade.
      const { auth, user } = await entrar();
      await gravar(auth, {
        "core.audit.view": ["admin", "owner"],
        "core.permission.manage": ["admin"],
      }).expect(400);

      const linhas = await h.db
        .select()
        .from(settings)
        .where(eq(settings.companyId, user.companyId));
      expect(linhas).toHaveLength(0);
    });
  });

  describe("permissao e estado da licenca", () => {
    it("nem um admin altera a matriz: e do owner e fixa", async () => {
      const { auth } = await entrar("admin");
      await gravar(auth, { "core.audit.view": ["admin", "owner"] }).expect(403);
    });

    it("licenca em RESTRITO suspende a configuracao, e mantem a leitura", async () => {
      const { auth } = await entrar();
      const vencida = signLicense(
        {
          license_id: "LIC-PERM",
          installation_id: h.license.code,
          customer: { name: "C", document: "1" },
          billing_model: "subscription",
          edition: "professional",
          modules: [],
          limits: { users: null, companies: null, branches: null },
          features: {},
          engine: "*",
          issued_at: "2020-01-01T00:00:00Z",
          // Vencida ha ~45 dias de carencia contratada de 30: estagio RESTRITO.
          valid_until: new Date(Date.now() - 45 * 86_400_000).toISOString(),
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

      const res = await gravar(auth, { "core.audit.view": ["admin", "owner"] }).expect(403);
      expect(res.body.code).toBe("LICENSE_STATE");

      // Ler continua: entender quem pode o que e diagnostico, e numa instalacao
      // vencida e justamente o que o suporte pergunta primeiro.
      await ler(auth).expect(200);
    });
  });
});
