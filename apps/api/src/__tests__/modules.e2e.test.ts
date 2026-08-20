import { companyModules, defineModule, type ModuleManifest } from "@nexora/core";
import { Test } from "@nestjs/testing";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../app.module";
import { configureApp } from "../app.setup";
import { LicenseService } from "../licensing/license.service";
import { loadEnv } from "../config/env";
import { ENGINE_VERSION_TOKEN, INSTALLED_MODULES_TOKEN } from "../modules/installed";
import { RequiresModule } from "../modules/module.decorator";
import { Controller, Get, Logger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Ctx, type RequestContext } from "../context/request-context";
import { RequiresPermission } from "../auth/permissions.decorator";
import { APP_DATABASE_URL, ADMIN_DATABASE_URL, resetDatabase, seedUser } from "./app.harness";
import { createDatabase, createPool, runMigrations, type Database } from "@nexora/core";
import { migrationsDirectory } from "../config/paths";
import { sql } from "drizzle-orm";

const api = "/api/v1";

/** Conjunto de teste: o kernel mais dois modulos com dependencia entre si. */
const TEST_MODULES: readonly ModuleManifest[] = [
  defineModule({ id: "core", name: "Nucleo", version: "0.1.0", engine: "*", licensable: false }),
  defineModule({
    id: "estoque",
    name: "Estoque",
    version: "1.0.0",
    engine: "^0.1.0",
    permissions: [{ key: "estoque.item.view", label: "Ver itens", default: ["viewer"] }],
    slots: {
      nav: [
        {
          group: "Estoque",
          key: "itens",
          href: "/estoque",
          label: "Itens",
          order: 30,
          permission: "estoque.item.view",
        },
      ],
    },
  }),
  defineModule({
    id: "vendas",
    name: "Vendas",
    version: "1.0.0",
    engine: "^0.1.0",
    dependsOn: ["estoque"],
    permissions: [{ key: "vendas.pedido.view", label: "Ver pedidos", default: ["viewer"] }],
  }),
];

/** Rota protegida por modulo, para provar que o gate age no BACKEND. */
@Controller("teste-vendas")
class TesteVendasController {
  @Get()
  @RequiresModule("vendas")
  @RequiresPermission("core.settings.view")
  listar(@Ctx() ctx: RequestContext) {
    return { ok: true, companyId: ctx.companyId };
  }
}

describe("sistema de modulos", () => {
  let app: NestExpressApplication;
  let licenca: LicenseService;
  let admin: Database;
  let pool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    process.env.DATABASE_URL = APP_DATABASE_URL;
    process.env.NODE_ENV = "development";
    process.env.RATE_LIMIT_ENABLED = "false";

    pool = createPool(ADMIN_DATABASE_URL, 5);
    admin = createDatabase(pool);
    await runMigrations(admin, migrationsDirectory());
    await admin.execute(
      sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nexora_app`,
    );

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TesteVendasController],
    })
      .overrideProvider(INSTALLED_MODULES_TOKEN)
      .useValue(TEST_MODULES)
      .overrideProvider(ENGINE_VERSION_TOKEN)
      .useValue("0.1.0")
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    // A mesma configuracao da partida de producao (app.setup.ts).
    configureApp(app, loadEnv());
    await app.init();
    licenca = app.get(LicenseService);
    await licenca.initialize();
    Logger.overrideLogger(false);
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  // `TRUNCATE users CASCADE` leva junto a `installation`, que a referencia:
  // reinicializar devolve o licenciamento ao estado de uma partida limpa.
  beforeEach(async () => {
    await resetDatabase(admin);
    await licenca.initialize();
  });

  async function autenticar(role: "admin" | "viewer" = "admin") {
    const user = await seedUser(admin, { role });
    const { body } = await request(app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    return { user, auth: `Bearer ${body.accessToken}` };
  }

  describe("estado inicial", () => {
    it("lista os modulos instalados como DISPONIVEIS, nao ativos", async () => {
      // Um modulo que chega numa atualizacao nao se liga sozinho no meio da
      // operacao de ninguem.
      const { auth } = await autenticar();
      const res = await request(app.getHttpServer())
        .get(`${api}/modules`)
        .set("Authorization", auth)
        .expect(200);

      const porId = Object.fromEntries(res.body.map((m: { moduleId: string }) => [m.moduleId, m]));
      expect(porId.estoque.state).toBe("available");
      expect(porId.vendas.state).toBe("available");
      expect(porId.core.licensable).toBe(false);
    });

    it("diz se cada modulo esta CONTRATADO, e nao so se esta ativo", async () => {
      // Sem este campo a tela nao consegue explicar por que um modulo nao liga:
      // o botao existiria, a chamada falharia com 4xx, e o administrador ficaria
      // sabendo por uma mensagem de erro o que deveria estar escrito ao lado do
      // modulo. Ativo e contratado sao perguntas diferentes (LICENSING.md 6.3).
      const { auth } = await autenticar();
      const res = await request(app.getHttpServer())
        .get(`${api}/modules`)
        .set("Authorization", auth)
        .expect(200);

      const porId = Object.fromEntries(res.body.map((m: { moduleId: string }) => [m.moduleId, m]));
      // O nucleo nao entra em licenca nenhuma: dizer que ele esta "fora" dela
      // mandaria o administrador procurar um contrato que nao existe.
      expect(porId.core.licensed).toBe(true);
      expect(porId.estoque.licensed).toBe(true);
    });
  });

  describe("o gate age no backend", () => {
    it("nega a rota do modulo enquanto a empresa nao o ativou", async () => {
      // Contratado, porem desligado nesta empresa: `MODULE_NOT_ACTIVE`, e nao
      // `MODULE_NOT_LICENSED`. Sao conversas diferentes (LICENSING.md 6.3) -
      // nao contratado e assunto comercial com o fabricante, desligado e uma
      // chave que o proprio administrador do cliente liga. Dizer "nao
      // licenciado" aqui mandaria o cliente ligar para vendas por algo que ele
      // resolve sozinho em dois cliques.
      const { auth } = await autenticar();
      const res = await request(app.getHttpServer())
        .get(`${api}/teste-vendas`)
        .set("Authorization", auth)
        .expect(403);
      expect(res.body.code).toBe("MODULE_NOT_ACTIVE");
    });

    it("libera a MESMA rota depois da ativacao, sem reiniciar o processo", async () => {
      const { auth } = await autenticar();

      await request(app.getHttpServer())
        .get(`${api}/teste-vendas`)
        .set("Authorization", auth)
        .expect(403);

      await request(app.getHttpServer())
        .post(`${api}/modules/estoque/activate`)
        .set("Authorization", auth)
        .expect(204);
      await request(app.getHttpServer())
        .post(`${api}/modules/vendas/activate`)
        .set("Authorization", auth)
        .expect(204);

      // Mesmo processo, mesma instancia da aplicacao: a ativacao vale na
      // requisicao seguinte.
      await request(app.getHttpServer())
        .get(`${api}/teste-vendas`)
        .set("Authorization", auth)
        .expect(200);
    });

    it("volta a negar depois da desativacao, tambem sem reiniciar", async () => {
      const { auth } = await autenticar();
      await request(app.getHttpServer())
        .post(`${api}/modules/estoque/activate`)
        .set("Authorization", auth)
        .expect(204);
      await request(app.getHttpServer())
        .post(`${api}/modules/vendas/activate`)
        .set("Authorization", auth)
        .expect(204);
      await request(app.getHttpServer())
        .get(`${api}/teste-vendas`)
        .set("Authorization", auth)
        .expect(200);

      await request(app.getHttpServer())
        .post(`${api}/modules/vendas/deactivate`)
        .set("Authorization", auth)
        .send({ reason: "nao usamos este trimestre" })
        .expect(204);

      await request(app.getHttpServer())
        .get(`${api}/teste-vendas`)
        .set("Authorization", auth)
        .expect(403);
    });
  });

  describe("dependencias", () => {
    it("recusa ativar um modulo cuja dependencia esta inativa, nomeando-a", async () => {
      const { auth } = await autenticar();
      const res = await request(app.getHttpServer())
        .post(`${api}/modules/vendas/activate`)
        .set("Authorization", auth)
        .expect(400);
      expect(res.body.message).toMatch(/estoque/);
    });

    it("recusa desativar um modulo do qual outro ATIVO depende", async () => {
      const { auth } = await autenticar();
      await request(app.getHttpServer())
        .post(`${api}/modules/estoque/activate`)
        .set("Authorization", auth)
        .expect(204);
      await request(app.getHttpServer())
        .post(`${api}/modules/vendas/activate`)
        .set("Authorization", auth)
        .expect(204);

      const res = await request(app.getHttpServer())
        .post(`${api}/modules/estoque/deactivate`)
        .set("Authorization", auth)
        .send({})
        .expect(400);
      expect(res.body.message).toMatch(/vendas/);
    });

    it("nao deixa desativar o nucleo", async () => {
      const { auth } = await autenticar();
      await request(app.getHttpServer())
        .post(`${api}/modules/core/deactivate`)
        .set("Authorization", auth)
        .send({})
        .expect(400);
    });

    it("responde 404 para modulo que nao esta instalado", async () => {
      const { auth } = await autenticar();
      await request(app.getHttpServer())
        .post(`${api}/modules/inexistente/activate`)
        .set("Authorization", auth)
        .expect(404);
    });
  });

  describe("desativar preserva os dados", () => {
    it("mantem a linha e registra o motivo, em vez de apagar", async () => {
      const { user, auth } = await autenticar();
      await request(app.getHttpServer())
        .post(`${api}/modules/estoque/activate`)
        .set("Authorization", auth)
        .expect(204);
      await request(app.getHttpServer())
        .post(`${api}/modules/estoque/deactivate`)
        .set("Authorization", auth)
        .send({ reason: "sazonal" })
        .expect(204);

      const [linha] = await admin
        .select()
        .from(companyModules)
        .where(eq(companyModules.companyId, user.companyId));

      expect(linha!.isActive).toBe(false);
      expect(linha!.deactivationReason).toBe("sazonal");
      // A ativacao anterior continua registrada: religar restaura o estado.
      expect(linha!.activatedAt).not.toBeNull();
    });
  });

  describe("navegacao", () => {
    it("so mostra o menu de modulo ativo", async () => {
      const { auth } = await autenticar();
      const antes = await request(app.getHttpServer())
        .get(`${api}/modules/navigation`)
        .set("Authorization", auth)
        .expect(200);
      expect(antes.body.nav).toHaveLength(0);

      await request(app.getHttpServer())
        .post(`${api}/modules/estoque/activate`)
        .set("Authorization", auth)
        .expect(204);

      const depois = await request(app.getHttpServer())
        .get(`${api}/modules/navigation`)
        .set("Authorization", auth)
        .expect(200);
      expect(depois.body.nav.map((n: { key: string }) => n.key)).toEqual(["itens"]);
    });

    /** Grava a matriz de permissoes, no escopo pedido. */
    async function gravarConcessoes(
      companyId: string,
      grants: Record<string, string[]>,
      escopo: { userId?: string } = {},
    ): Promise<void> {
      await admin.execute(sql`
        INSERT INTO settings (id, company_id, branch_id, user_id, key, value)
        VALUES (gen_random_uuid(), ${companyId}, NULL, ${escopo.userId ?? null},
                'core.role_grants', ${JSON.stringify(grants)})
      `);
    }

    /** Segundo usuario NA MESMA empresa, com outro papel. */
    async function acompanhante(companyId: string, role: "viewer" | "manager") {
      const user = await seedUser(admin, { role, companyId });
      const { body } = await request(app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: user.email, password: user.password })
        .expect(200);
      return { user, auth: `Bearer ${body.accessToken}` };
    }

    it("esconde o item quando a EMPRESA restringiu a permissao", async () => {
      // O defeito: a navegacao decidia com o catalogo padrao e ignorava as
      // concessoes da empresa, enquanto o guard de cada rota as considerava. O
      // menu passava a discordar do backend nas duas direcoes - item visivel que
      // responde 403, e item ausente para quem a empresa autorizou. O menu nao
      // protege nada, mas tem de dizer a verdade.
      const gestor = await autenticar();
      await request(app.getHttpServer())
        .post(`${api}/modules/estoque/activate`)
        .set("Authorization", gestor.auth)
        .expect(204);

      const espectador = await acompanhante(gestor.user.companyId, "viewer");
      // Por padrao `estoque.item.view` vale a partir de `viewer`; aqui a empresa
      // reserva o item ao papel `manager`.
      await gravarConcessoes(gestor.user.companyId, { "estoque.item.view": ["manager"] });

      const res = await request(app.getHttpServer())
        .get(`${api}/modules/navigation`)
        .set("Authorization", espectador.auth)
        .expect(200);
      expect(res.body.nav.map((n: { key: string }) => n.key)).not.toContain("itens");
    });

    it("ignora concessao gravada em escopo de USUARIO", async () => {
      // `settings` e unica por (chave, empresa, filial, usuario). A leitura
      // filtrava apenas por empresa e chave, com `limit(1)` e sem ordem: uma
      // linha de escopo pessoal sob a mesma chave podia ser devolvida como se
      // fosse a matriz da empresa - e qual linha ganhava dependia do plano de
      // execucao. A matriz de papeis e por EMPRESA; filial e usuario nao a
      // sobrescrevem.
      const gestor = await autenticar();
      await request(app.getHttpServer())
        .post(`${api}/modules/estoque/activate`)
        .set("Authorization", gestor.auth)
        .expect(204);

      const espectador = await acompanhante(gestor.user.companyId, "viewer");
      await gravarConcessoes(
        gestor.user.companyId,
        { "estoque.item.view": ["manager"] },
        { userId: espectador.user.userId },
      );

      // Sem linha de escopo EMPRESA, vale o padrao do catalogo - que inclui
      // `viewer`.
      const res = await request(app.getHttpServer())
        .get(`${api}/modules/navigation`)
        .set("Authorization", espectador.auth)
        .expect(200);
      expect(res.body.nav.map((n: { key: string }) => n.key)).toContain("itens");
    });
  });

  describe("isolamento entre empresas", () => {
    it("ativar numa empresa nao ativa na outra", async () => {
      const a = await autenticar();
      const b = await autenticar();

      await request(app.getHttpServer())
        .post(`${api}/modules/estoque/activate`)
        .set("Authorization", a.auth)
        .expect(204);

      const daOutra = await request(app.getHttpServer())
        .get(`${api}/modules`)
        .set("Authorization", b.auth)
        .expect(200);

      const estoque = daOutra.body.find((m: { moduleId: string }) => m.moduleId === "estoque");
      expect(estoque.state).toBe("available");
    });
  });

  describe("permissao para gerenciar modulos", () => {
    it("nega a ativacao a quem nao tem core.settings.manage", async () => {
      const { auth } = await autenticar("viewer");
      const res = await request(app.getHttpServer())
        .post(`${api}/modules/estoque/activate`)
        .set("Authorization", auth)
        .expect(403);
      expect(res.body.code).toBe("PERMISSION_DENIED");
    });
  });
});
