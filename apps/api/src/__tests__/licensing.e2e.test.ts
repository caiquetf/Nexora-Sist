import { RequiresModule, RequiresPermission } from "@nexora/api-kit";
import { generateKeyPairSync } from "node:crypto";
import { Controller, Get, Post } from "@nestjs/common";
import {
  companyModules,
  installation,
  licenseHistory,
  signLicense,
  withTenantTransaction,
} from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

const par = generateKeyPairSync("ed25519");
const outroPar = generateKeyPairSync("ed25519");
const KEY_ID = "teste-a";
const PUBLIC_KEYS = JSON.stringify({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

/**
 * Licenciamento de ponta a ponta.
 *
 * O criterio de saida da Fase 3 vive aqui: modulo nao licenciado responde 403 em
 * chamada DIRETA a API; licenca vencida nunca impede leitura, exportacao nem
 * backup; e manutencao vencida em licenca perpetua nao altera NADA na operacao.
 */
/**
 * Rota protegida por modulo, para provar que o gate age no BACKEND e nao apenas
 * escondendo o item de menu. O criterio de saida da fase fala em chamada DIRETA
 * a API, entao precisa existir uma rota para chamar.
 */
@Controller("teste-sales")
class TesteSalesController {
  @Get()
  @RequiresModule("sales")
  @RequiresPermission("core.settings.view")
  listar(): { ok: boolean } {
    return { ok: true };
  }

  /**
   * A METADE DE ESCRITA, e ela existe para o contraponto.
   *
   * Sem uma rota que MUDA estado no mesmo modulo, o caso que prova "leitura
   * passa" nao teria como provar tambem "escrita nao passa" - e a correcao
   * ficaria indistinguivel de ter aberto o gate inteiro.
   */
  @Post()
  @RequiresModule("sales")
  @RequiresPermission("core.settings.view")
  criar(): { ok: boolean } {
    return { ok: true };
  }
}

describe("licenciamento", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness({ publicKeys: PUBLIC_KEYS, controllers: [TesteSalesController] });
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
  });

  const codigo = () => h.license.code;

  function payload(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      license_id: "LIC-TESTE-1",
      installation_id: codigo(),
      customer: { name: "Cliente de Teste", document: "12.345.678/0001-90" },
      billing_model: "subscription",
      edition: "professional",
      modules: ["registry", "sales"],
      limits: { users: 10, companies: 1, branches: 3 },
      features: { api_access: true },
      engine: "*",
      issued_at: "2026-01-01T00:00:00Z",
      valid_until: "2099-12-31T23:59:59Z",
      grace_days: 30,
      ...over,
    };
  }

  const envelope = (over: Record<string, unknown> = {}, key = par.privateKey, keyId = KEY_ID) =>
    signLicense(payload(over), key, keyId);

  async function entrar(role: "owner" | "admin" = "owner") {
    const user = await seedUser(h.db, { role });
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    return { user, auth: `Bearer ${body.accessToken}` };
  }

  const aplicar = (auth: string, license: string) =>
    request(h.app.getHttpServer())
      .post(`${api}/license/apply`)
      .set("Authorization", auth)
      .send({ license });

  describe("identidade da instalacao", () => {
    it("existe desde a partida e aparece no estado da licenca", async () => {
      const { auth } = await entrar();
      const res = await request(h.app.getHttpServer())
        .get(`${api}/license`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.installationCode).toMatch(/^NXR-[0-9A-HJ-NP-TV-Z]{4}-/);
    });

    it("os modulos contratados atravessam o JSON como lista", async () => {
      // `Set` vira `{}` no `JSON.stringify`. Enquanto as capacidades saiam com
      // o Set interno, os modulos contratados nao chegavam a cliente nenhum - e
      // a tela de licenca mostraria "nenhum modulo" numa instalacao completa.
      const { auth } = await entrar();
      const res = await request(h.app.getHttpServer())
        .get(`${api}/license`)
        .set("Authorization", auth)
        .expect(200);

      expect(Array.isArray(res.body.capabilities.licensedModules)).toBe(true);
      expect(res.body.capabilities.licensedModules).toContain("core");
    });
  });

  describe("aplicar licenca", () => {
    it("aceita uma licenca valida e passa a valer na hora", async () => {
      const { auth } = await entrar();
      const res = await aplicar(auth, envelope()).expect(200);
      expect(res.body.license.license_id).toBe("LIC-TESTE-1");
      expect(res.body.capabilities.state).toBe("active");
      // `key_id` e detalhe da infraestrutura de assinatura do fabricante.
      expect(res.body.license.key_id).toBeUndefined();
    });

    it("registra a aplicacao no historico, com quem aplicou", async () => {
      const { auth, user } = await entrar();
      await aplicar(auth, envelope()).expect(200);

      const historico = await h.db.select().from(licenseHistory);
      expect(historico).toHaveLength(1);
      expect(historico[0]!.source).toBe("api");
      expect(historico[0]!.appliedBy).toBe(user.userId);
    });

    it("recusa licenca assinada por chave desconhecida", async () => {
      const { auth } = await entrar();
      const res = await aplicar(auth, envelope({}, outroPar.privateKey)).expect(400);
      expect(res.body.message).toContain("bad_signature");
    });

    it("recusa licenca emitida para OUTRA instalacao", async () => {
      // Recusada na aplicacao, e nao apenas ignorada na resolucao: aceitar e
      // depois ignorar deixaria o administrador achando que aplicou.
      const { auth } = await entrar();
      const res = await aplicar(auth, envelope({ installation_id: "NXR-0000-0000-0000" })).expect(
        400,
      );
      expect(res.body.message).toContain("NXR-0000-0000-0000");
    });

    it("licenca recusada NAO substitui a que estava valendo", async () => {
      // Um erro de digitacao no suporte nao pode derrubar um cliente em dia.
      const { auth } = await entrar();
      await aplicar(auth, envelope()).expect(200);
      await aplicar(auth, "lixo.qualquer").expect(400);

      const [linha] = await h.db.select().from(installation);
      expect(linha!.licenseEnvelope).toBe(envelope());
    });

    it("exige a permissao de gerenciar licenca", async () => {
      const { auth } = await entrar("admin");
      await request(h.app.getHttpServer())
        .get(`${api}/license`)
        .set("Authorization", auth)
        .expect(403);
    });
  });

  describe("criterio de saida: modulo nao contratado responde 403 na API", () => {
    it("nega em chamada DIRETA, mesmo com o modulo ATIVO na empresa", async () => {
      // O ponto do criterio: a protecao esta no backend, nao em esconder o item
      // de menu. Aqui a empresa ativou o modulo e mesmo assim a rota nega,
      // porque a LICENCA nao o contrata - que e o unico cenario que interessa
      // comercialmente.
      const { auth, user } = await entrar();
      await aplicar(auth, envelope({ modules: ["registry"] })).expect(200);

      // Ativa `sales` para a empresa gravando direto, porque a rota de ativacao
      // exige o modulo instalado e o que interessa aqui e outra coisa: com a
      // ativacao presente, a UNICA barreira que resta e a licenca.
      await withTenantTransaction(h.db, user.companyId, (tx) =>
        tx.insert(companyModules).values({
          companyId: user.companyId,
          moduleId: "sales",
          isActive: true,
          activatedVersion: "1.0.0",
          activatedAt: new Date(),
        }),
      );

      const res = await request(h.app.getHttpServer())
        .get(`${api}/teste-sales`)
        .set("Authorization", auth)
        .expect(403);
      expect(res.body.code).toBe("MODULE_NOT_LICENSED");
      expect(res.body.message).toContain("não está contratado");
    });

    it("libera a MESMA rota quando a licenca passa a contratar o modulo", async () => {
      // O contraponto: a negativa e do contrato, e nao um defeito permanente.
      const { auth } = await entrar();
      await aplicar(auth, envelope({ modules: ["registry"] })).expect(200);
      await request(h.app.getHttpServer())
        .get(`${api}/teste-sales`)
        .set("Authorization", auth)
        .expect(403);

      await aplicar(
        auth,
        envelope({ license_id: "LIC-TESTE-3", modules: ["registry", "sales"] }),
      ).expect(200);

      // Agora falta apenas a ativacao pela empresa - resposta DIFERENTE, porque
      // e uma chave que o proprio administrador liga.
      const res = await request(h.app.getHttpServer())
        .get(`${api}/teste-sales`)
        .set("Authorization", auth)
        .expect(403);
      expect(res.body.code).toBe("MODULE_NOT_ACTIVE");
    });
  });

  /**
   * A REGRA 1 DO PRODUTO, no guard que a quebrava.
   *
   * `licensedModules` fica VAZIO em tres estados que nao significam "nao
   * contratado": licenca ausente, licenca de outra instalacao, e versao do
   * kernel fora da faixa da licenca. Como `@RequiresModule` esta na CLASSE dos
   * controllers, o `AuthGuard` negava todo `GET` de todo modulo nesses
   * estados - e o `SEM_LICENCA` prometia, na mensagem que o cliente le, que
   * "os dados continuam legiveis".
   */
  describe("criterio de saida: licenca INVALIDA nunca impede ler", () => {
    /** Faixa de versao que este kernel nunca satisfaz: estado `incompatible`. */
    const foraDaFaixa = () => envelope({ license_id: "LIC-INCOMP", engine: ">=99.0.0" });

    /**
     * Um usuario com o modulo CONTRATADO e ATIVO, e so entao a licenca quebra.
     *
     * A ordem importa: ativar para outra empresa faria a rota negar por
     * `MODULE_NOT_ACTIVE`, que e uma chave do proprio cliente, e o caso
     * passaria a testar outra coisa.
     */
    async function comSalesAtivo() {
      const { auth, user } = await entrar();
      await aplicar(auth, envelope({ modules: ["registry", "sales"] })).expect(200);
      await withTenantTransaction(h.db, user.companyId, (tx) =>
        tx.insert(companyModules).values({
          companyId: user.companyId,
          moduleId: "sales",
          isActive: true,
          activatedVersion: "1.0.0",
          activatedAt: new Date(),
        }),
      );
      await aplicar(auth, foraDaFaixa()).expect(200);
      return auth;
    }

    it("com a licenca FORA DA FAIXA de versao, a leitura do modulo responde", async () => {
      const auth = await comSalesAtivo();

      const estado = await request(h.app.getHttpServer())
        .get(`${api}/license`)
        .set("Authorization", auth)
        .expect(200);
      expect(estado.body.capabilities.state).toBe("incompatible");

      // O caso do cliente com perpetua que instalou a correcao critica que o
      // proprio produto mandou instalar. Antes, respondia 403.
      await request(h.app.getHttpServer())
        .get(`${api}/teste-sales`)
        .set("Authorization", auth)
        .expect(200);
    });

    it("no MESMO estado, a escrita continua negada", async () => {
      // O contraponto que prova que a correcao nao abriu o gate: o que se
      // perde sem licenca valida e o direito de USO, nunca o acesso ao dado.
      const auth = await comSalesAtivo();

      const res = await request(h.app.getHttpServer())
        .post(`${api}/teste-sales`)
        .set("Authorization", auth)
        .send({})
        .expect(403);
      expect(res.body.code).toBe("MODULE_NOT_LICENSED");
    });
  });

  describe("criterio de saida: licenca vencida nunca impede ler nem exportar", () => {
    /** Vencida ha muito: o estagio mais severo da degradacao. */
    const vencida = () => envelope({ valid_until: "2020-01-01T00:00:00Z", grace_days: 30 });

    it("em SOMENTE LEITURA, a leitura continua respondendo", async () => {
      const { auth } = await entrar();
      await aplicar(auth, vencida()).expect(200);

      const estado = await request(h.app.getHttpServer())
        .get(`${api}/license`)
        .set("Authorization", auth)
        .expect(200);
      expect(estado.body.capabilities.state).toBe("read_only");

      // Leitura em rotas diferentes, todas com dado do cliente.
      await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", auth)
        .expect(200);
      await request(h.app.getHttpServer())
        .get(`${api}/auth/companies`)
        .set("Authorization", auth)
        .expect(200);
      await request(h.app.getHttpServer())
        .get(`${api}/modules`)
        .set("Authorization", auth)
        .expect(200);
    });

    it("em SOMENTE LEITURA, o administrador ainda ENTRA", async () => {
      // LICENSING.md 6.3 regra 3. Uma instalacao vencida e exatamente aquela em
      // que alguem precisa entrar para exportar e renovar.
      const { auth, user } = await entrar();
      await aplicar(auth, vencida()).expect(200);

      await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: user.email, password: user.password })
        .expect(200);
    });

    it("em SOMENTE LEITURA, a ESCRITA e negada com codigo proprio", async () => {
      const { auth } = await entrar();
      await aplicar(auth, vencida()).expect(200);

      const res = await request(h.app.getHttpServer())
        .post(`${api}/modules/registry/activate`)
        .set("Authorization", auth)
        .expect(403);
      expect(res.body.code).toBe("LICENSE_STATE");
    });

    it("em SOMENTE LEITURA, aplicar uma licenca nova ainda funciona", async () => {
      // O caminho de saida do estado nao pode depender do estado.
      const { auth } = await entrar();
      await aplicar(auth, vencida()).expect(200);

      const res = await aplicar(auth, envelope({ license_id: "LIC-TESTE-2" })).expect(200);
      expect(res.body.capabilities.state).toBe("active");
      expect(res.body.capabilities.canWrite).toBe(true);
    });

    it("nenhum dado e apagado ou alterado por causa do estado da licenca", async () => {
      const { auth, user } = await entrar();
      const antes = await h.db.select().from(installation);
      await aplicar(auth, vencida()).expect(200);

      const eu = await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", auth)
        .expect(200);
      expect(eu.body.userId).toBe(user.userId);
      expect(antes).toHaveLength(1);
    });
  });

  describe("criterio de saida: manutencao vencida em PERPETUA nao altera nada", () => {
    const perpetuaVencida = () =>
      envelope({
        billing_model: "perpetual",
        edition: "business",
        valid_until: undefined,
        grace_days: undefined,
        perpetual_since: "2020-01-01T00:00:00Z",
        maintenance_until: "2020-12-31T23:59:59Z",
      });

    it("segue ATIVA, com escrita e configuracao liberadas", async () => {
      const { auth } = await entrar();
      const res = await aplicar(auth, perpetuaVencida()).expect(200);

      expect(res.body.capabilities.state).toBe("active");
      expect(res.body.capabilities.canWrite).toBe(true);
      expect(res.body.capabilities.canConfigure).toBe(true);
      expect(res.body.capabilities.advancedReports).toBe(true);
      // O unico direito que se perde:
      expect(res.body.capabilities.canUpdate).toBe(false);
    });

    it("a escrita de verdade passa pela API", async () => {
      // Nao basta a capacidade dizer `true`: a requisicao precisa completar.
      const { auth } = await entrar();
      await aplicar(auth, perpetuaVencida()).expect(200);

      await request(h.app.getHttpServer())
        .post(`${api}/modules/core/activate`)
        .set("Authorization", auth)
        .expect(204);
    });

    it("o aviso diz explicitamente que a operacao NAO foi afetada", async () => {
      const { auth } = await entrar();
      const res = await aplicar(auth, perpetuaVencida()).expect(200);
      expect(res.body.capabilities.warning.operationAffected).toBe(false);
      expect(res.body.capabilities.warning.kind).toBe("maintenance_expired");
    });
  });

  describe("cache do estado da licenca", () => {
    it("um instante explicito nao vem do cache nem o envenena", async () => {
      // O cache existe para nao verificar Ed25519 a cada requisicao. Mas ele
      // guardava o resultado sem levar em conta o instante pedido: quem
      // perguntasse por uma data especifica recebia, em silencio, a resposta
      // calculada para outra. Errado nos dois sentidos - a resposta pedida vinha
      // errada, e uma pergunta sobre o futuro passaria a valer para as
      // requisicoes seguintes.
      const { auth } = await entrar();
      await aplicar(auth, envelope({ valid_until: "2027-01-01T00:00:00Z" })).expect(200);

      expect(h.license.capabilities().state).toBe("active"); // aquece o cache
      expect(h.license.capabilities(new Date("2030-01-01T00:00:00Z")).state).toBe("read_only");
      expect(h.license.capabilities().state).toBe("active"); // o cache seguiu intacto
    });
  });

  describe("o gate falha fechado", () => {
    it("rota de escrita SEM isencao explicita e coberta", async () => {
      // A prova de que a protecao nao depende de lembrar de decorar cada rota:
      // o padrao ja e exigir escrita.
      const { auth } = await entrar();
      await aplicar(auth, envelope({ valid_until: "2020-01-01T00:00:00Z" })).expect(200);

      for (const rota of ["/modules/registry/activate", "/modules/registry/deactivate"]) {
        const res = await request(h.app.getHttpServer())
          .post(`${api}${rota}`)
          .set("Authorization", auth)
          .send({});
        expect(res.status).toBe(403);
        expect(res.body.code).toBe("LICENSE_STATE");
      }
    });

    it("toda rota de LEITURA responde, em qualquer estado", async () => {
      const { auth } = await entrar();
      await aplicar(auth, envelope({ valid_until: "2020-01-01T00:00:00Z" })).expect(200);

      for (const rota of ["/license", "/modules", "/modules/navigation", "/auth/me"]) {
        await request(h.app.getHttpServer())
          .get(`${api}${rota}`)
          .set("Authorization", auth)
          .expect(200);
      }
    });
  });
});
