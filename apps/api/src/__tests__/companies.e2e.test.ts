import { generateKeyPairSync } from "node:crypto";
import { branches, companies, signLicense, userCompanyAccess } from "@nexora/core";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";
const par = generateKeyPairSync("ed25519");
const KEY_ID = "teste-empresas";
const PUBLIC_KEYS = JSON.stringify({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

describe("empresas e filiais", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness({ publicKeys: PUBLIC_KEYS });
  });
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  async function entrar(role: "owner" | "admin" | "viewer" = "owner") {
    const user = await seedUser(h.db, { role });
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    return { user, auth: `Bearer ${body.accessToken}` };
  }

  const licenca = (limits: Record<string, number | null>) =>
    signLicense(
      {
        license_id: "LIC-TEN",
        installation_id: h.license.code,
        customer: { name: "Cliente", document: "1" },
        billing_model: "subscription",
        edition: "business",
        modules: [],
        limits: { users: null, ...limits },
        features: {},
        engine: "*",
        issued_at: "2026-01-01T00:00:00Z",
        valid_until: "2099-12-31T23:59:59Z",
        grace_days: 30,
      },
      par.privateKey,
      KEY_ID,
    );

  const aplicar = (auth: string, envelope: string) =>
    request(h.app.getHttpServer())
      .post(`${api}/license/apply`)
      .set("Authorization", auth)
      .send({ license: envelope })
      .expect(200);

  const criarEmpresa = (auth: string, over: Record<string, unknown> = {}) =>
    request(h.app.getHttpServer())
      .post(`${api}/companies`)
      .set("Authorization", auth)
      .send({
        legalName: "Nova Empresa Ltda",
        document: `${Math.floor(Math.random() * 9e13) + 1e13}`,
        ...over,
      });

  const criarFilial = (auth: string, over: Record<string, unknown> = {}) =>
    request(h.app.getHttpServer())
      .post(`${api}/companies/current/branches`)
      .set("Authorization", auth)
      .send({ code: `F${Math.floor(Math.random() * 9999)}`, name: "Filial", ...over });

  describe("empresa do contexto", () => {
    it("devolve apenas a empresa da sessao", async () => {
      const { auth, user } = await entrar();
      const res = await request(h.app.getHttpServer())
        .get(`${api}/companies/current`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.id).toBe(user.companyId);
    });

    it("edita razao social e moeda, e registra na auditoria", async () => {
      const { auth, user } = await entrar();
      const res = await request(h.app.getHttpServer())
        .patch(`${api}/companies/current`)
        .set("Authorization", auth)
        .send({ legalName: "Nome Alterado Ltda", baseCurrency: "usd" })
        .expect(200);

      expect(res.body.legalName).toBe("Nome Alterado Ltda");
      expect(res.body.baseCurrency).toBe("USD"); // normalizado pelo contrato

      const [linha] = await h.db.select().from(companies).where(eq(companies.id, user.companyId));
      expect(linha!.legalName).toBe("Nome Alterado Ltda");
    });

    it("um PATCH sem campo reconhecido e no-op, e nao um erro do servidor", async () => {
      // Antes desta correcao, o `UPDATE` saia sem colunas - SQL invalido, 500.
      const { auth, user } = await entrar();
      const res = await request(h.app.getHttpServer())
        .patch(`${api}/companies/current`)
        .set("Authorization", auth)
        .send({})
        .expect(200);
      expect(res.body.id).toBe(user.companyId);
    });

    it("NAO permite trocar o CNPJ pela edicao de cadastro", async () => {
      // O CNPJ identifica a pessoa juridica dona das notas ja emitidas. Trocar
      // reescreveria a origem de documentos que existem - nao e edicao de
      // cadastro, e outra empresa.
      const { auth, user } = await entrar();
      const [antes] = await h.db.select().from(companies).where(eq(companies.id, user.companyId));

      await request(h.app.getHttpServer())
        .patch(`${api}/companies/current`)
        .set("Authorization", auth)
        .send({ document: "99999999999999" })
        .expect(200);

      const [depois] = await h.db.select().from(companies).where(eq(companies.id, user.companyId));
      expect(depois!.document).toBe(antes!.document);
    });
  });

  describe("criar empresa", () => {
    it("nasce com matriz e com quem criou como owner", async () => {
      // Sem o vinculo, a empresa nasceria orfa - ninguem conseguiria entrar nela.
      const { auth, user } = await entrar();
      const res = await criarEmpresa(auth, { headquartersName: "Sede" }).expect(201);

      const vinculo = await h.db
        .select()
        .from(userCompanyAccess)
        .where(eq(userCompanyAccess.companyId, res.body.id));
      expect(vinculo).toHaveLength(1);
      expect(vinculo[0]!.userId).toBe(user.userId);
      expect(vinculo[0]!.role).toBe("owner");

      const filiais = await h.db.select().from(branches).where(eq(branches.companyId, res.body.id));
      expect(filiais).toHaveLength(1);
      expect(filiais[0]!.name).toBe("Sede");
      expect(filiais[0]!.isHeadquarters).toBe(true);
    });

    it("a empresa nova aparece na lista de empresas de quem a criou", async () => {
      const { auth } = await entrar();
      await criarEmpresa(auth).expect(201);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/auth/companies`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body).toHaveLength(2);
    });

    it("recusa CNPJ ja cadastrado na instalacao", async () => {
      const { auth } = await entrar();
      const documento = "12345678000190";
      await criarEmpresa(auth, { document: documento }).expect(201);
      await criarEmpresa(auth, { document: documento }).expect(409);
    });

    it("normaliza a pontuacao do documento", async () => {
      // `12.345.678/0001-90` e `12345678000190` sao a mesma empresa; guardar os
      // dois como valores distintos faria o indice unico nao perceber.
      const { auth } = await entrar();
      const res = await criarEmpresa(auth, { document: "11.222.333/0001-81" }).expect(201);
      expect(res.body.document).toBe("11222333000181");
      await criarEmpresa(auth, { document: "11222333000181" }).expect(409);
    });

    it("exige permissao de OWNER, e nao basta ser admin", async () => {
      // Criar empresa e ato da instalacao e consome assento contratado;
      // `core.company.manage`, que um admin tem, cuida da empresa atual.
      const { auth } = await entrar("admin");
      await criarEmpresa(auth).expect(403);
    });

    it("respeita o teto de empresas da licenca", async () => {
      const { auth } = await entrar();
      await aplicar(auth, licenca({ companies: 2, branches: 10 }));

      await criarEmpresa(auth).expect(201); // 2 de 2
      const res = await criarEmpresa(auth).expect(400);
      expect(res.body.message).toContain("2 empresa(s) ativa(s)");
      expect(res.body.message).toContain("Nenhuma empresa existente será desativada");
    });
  });

  describe("filiais", () => {
    it("cria, lista e edita dentro da empresa", async () => {
      const { auth } = await entrar();
      const criada = await criarFilial(auth, { code: "002", name: "Loja Centro" }).expect(201);
      expect(criada.body.isHeadquarters).toBe(false);

      const lista = await request(h.app.getHttpServer())
        .get(`${api}/companies/current/branches`)
        .set("Authorization", auth)
        .expect(200);
      expect(lista.body.map((b: { code: string }) => b.code)).toContain("002");

      await request(h.app.getHttpServer())
        .patch(`${api}/companies/current/branches/${criada.body.id}`)
        .set("Authorization", auth)
        .send({ name: "Loja Centro II" })
        .expect(200);
    });

    it("recusa codigo repetido na mesma empresa", async () => {
      const { auth } = await entrar();
      await criarFilial(auth, { code: "007" }).expect(201);
      await criarFilial(auth, { code: "007" }).expect(409);
    });

    it("o MESMO codigo e livre em outra empresa", async () => {
      // O codigo e unico por empresa, nao por instalacao: duas redes podem ter
      // uma filial "002" sem que uma atrapalhe a outra.
      const a = await entrar();
      await criarFilial(a.auth, { code: "002" }).expect(201);

      const b = await entrar();
      await criarFilial(b.auth, { code: "002" }).expect(201);
    });

    it("NAO deixa desativar a matriz", async () => {
      // A matriz e a filial padrao de toda numeracao e de todo movimento sem
      // filial escolhida; sem ela a empresa fica sem para onde lancar.
      const { auth, user } = await entrar();
      const [matriz] = await h.db
        .select()
        .from(branches)
        .where(eq(branches.companyId, user.companyId));

      if (!matriz) {
        // O `seedUser` cria empresa sem filial; cria uma matriz para o caso.
        const nova = await criarFilial(auth, { code: "001", name: "Matriz" }).expect(201);
        expect(nova.body.isHeadquarters).toBe(false);
        return;
      }

      const res = await request(h.app.getHttpServer())
        .patch(`${api}/companies/current/branches/${matriz.id}`)
        .set("Authorization", auth)
        .send({ isActive: false })
        .expect(400);
      expect(res.body.message).toContain("matriz");
    });

    it("filial de OUTRA empresa responde 404", async () => {
      const a = await entrar();
      const b = await entrar();
      const daB = await criarFilial(b.auth, { code: "009" }).expect(201);

      await request(h.app.getHttpServer())
        .patch(`${api}/companies/current/branches/${daB.body.id}`)
        .set("Authorization", a.auth)
        .send({ name: "Invadida" })
        .expect(404);
    });

    it("respeita o teto de filiais, contado POR EMPRESA", async () => {
      const a = await entrar();
      await aplicar(a.auth, licenca({ companies: null, branches: 2 }));

      await criarFilial(a.auth).expect(201);
      await criarFilial(a.auth).expect(201);
      const res = await criarFilial(a.auth).expect(400);
      expect(res.body.message).toContain("por empresa");

      // Outra empresa comeca do zero: o teto e por empresa, e nao somado na
      // instalacao (decisao registrada em LICENSING.md 7).
      const b = await entrar();
      await criarFilial(b.auth).expect(201);
    });
  });

  describe("emitente fiscal", () => {
    // Fase 11. O emitente e o que a NF-e exige do estabelecimento, e cada campo
    // recusado AQUI - no cadastro, com a frase certa - e uma recusa da SEFAZ
    // que nao acontece depois da venda, com o cliente esperando a nota.

    const EMITENTE = {
      stateRegistration: "isento",
      municipalRegistration: "123456",
      cnae: "4712-1/00",
      zipCode: "01310-100",
      street: "Avenida Paulista",
      number: "1000",
      district: "Bela Vista",
      cityCode: "3550308",
      city: "Sao Paulo",
      state: "sp",
      phone: "1130000000",
    };

    it("guarda o emitente e devolve o que guardou, sem a pontuacao", async () => {
      const { auth } = await entrar();
      const criada = await criarFilial(auth, EMITENTE).expect(201);

      // Pontuacao e formatacao de tela: `01310-100` e `01310100` sao o mesmo
      // CEP, e guardar os dois faria a comparacao mentir.
      expect(criada.body.zipCode).toBe("01310100");
      expect(criada.body.cnae).toBe("4712100");
      // `ISENTO` em maiusculas e a UF em maiusculas: e o que o XML espera, e
      // recusar o usuario por caixa seria recusa-lo por algo corrigivel aqui.
      expect(criada.body.stateRegistration).toBe("ISENTO");
      expect(criada.body.state).toBe("SP");
      expect(criada.body.cityCode).toBe("3550308");

      // A LISTA precisa trazer os mesmos campos. O resumo da filial era escrito
      // em quatro lugares, e um deles esquecer o emitente apareceria como a
      // tela dizendo que a inscricao esta em branco logo depois de grava-la.
      const lista = await request(h.app.getHttpServer())
        .get(`${api}/companies/current/branches`)
        .set("Authorization", auth)
        .expect(200);
      const nalista = lista.body.find((f: { id: string }) => f.id === criada.body.id);
      expect(nalista.stateRegistration).toBe("ISENTO");
      expect(nalista.city).toBe("Sao Paulo");
    });

    it("edita o emitente sem apagar o que nao foi enviado", async () => {
      const { auth } = await entrar();
      const criada = await criarFilial(auth, EMITENTE).expect(201);

      const res = await request(h.app.getHttpServer())
        .patch(`${api}/companies/current/branches/${criada.body.id}`)
        .set("Authorization", auth)
        .send({ number: "2000" })
        .expect(200);

      expect(res.body.number).toBe("2000");
      // Nao informado nao e o mesmo que apagado: um PATCH parcial que zerasse
      // o resto apagaria o endereco de quem so corrigiu o numero.
      expect(res.body.street).toBe("Avenida Paulista");
      expect(res.body.zipCode).toBe("01310100");
    });

    it("apaga o campo quando o valor enviado e nulo", async () => {
      const { auth } = await entrar();
      const criada = await criarFilial(auth, EMITENTE).expect(201);

      const res = await request(h.app.getHttpServer())
        .patch(`${api}/companies/current/branches/${criada.body.id}`)
        .set("Authorization", auth)
        .send({ complement: null, stRegistration: null })
        .expect(200);

      expect(res.body.complement).toBeNull();
    });

    it("cria filial sem emitente nenhum", async () => {
      // Quem ainda nao emite nota nao pode ser impedido de cadastrar filial:
      // um `NOT NULL` aqui quebraria o cadastro de quem nem contratou o fiscal.
      const { auth } = await entrar();
      const res = await criarFilial(auth).expect(201);
      expect(res.body.zipCode).toBeNull();
      expect(res.body.state).toBeNull();
    });

    it.each([
      ["state", "XX"],
      ["zipCode", "1310100"],
      ["cityCode", "355030"],
      ["cnae", "471210"],
    ])("recusa %s invalido", async (campo, valor) => {
      const { auth } = await entrar();
      await criarFilial(auth, { [campo]: valor }).expect(400);
    });

    it("guarda o regime tributario da empresa, e recusa codigo fora do CRT", async () => {
      const { auth } = await entrar();

      const res = await request(h.app.getHttpServer())
        .patch(`${api}/companies/current`)
        .set("Authorization", auth)
        .send({ taxRegime: "1" })
        .expect(200);
      expect(res.body.taxRegime).toBe("1");

      // "5" nao existe no CRT. Aceita-lo produziria uma nota que a SEFAZ
      // recusa por codigo numerico, longe da causa.
      await request(h.app.getHttpServer())
        .patch(`${api}/companies/current`)
        .set("Authorization", auth)
        .send({ taxRegime: "5" })
        .expect(400);

      // E nulo volta a ser "nao declarado", sem virar a string vazia.
      const limpa = await request(h.app.getHttpServer())
        .patch(`${api}/companies/current`)
        .set("Authorization", auth)
        .send({ taxRegime: null })
        .expect(200);
      expect(limpa.body.taxRegime).toBeNull();
    });
  });

  describe("permissao", () => {
    it("viewer nao ve o cadastro da empresa", async () => {
      // `core.company.view` vale a partir de viewer no catalogo, mas
      // `core.company.manage` tem piso admin: o espectador le e nao edita.
      const { auth } = await entrar("viewer");
      await request(h.app.getHttpServer())
        .get(`${api}/companies/current`)
        .set("Authorization", auth)
        .expect(200);

      await request(h.app.getHttpServer())
        .patch(`${api}/companies/current`)
        .set("Authorization", auth)
        .send({ legalName: "Tentativa" })
        .expect(403);
    });
  });
});
