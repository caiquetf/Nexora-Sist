import { generateKeyPairSync } from "node:crypto";
import {
  branches,
  signLicense,
  userCompanyAccess,
  users,
  withTenantTransaction,
} from "@nexora/core";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";
const par = generateKeyPairSync("ed25519");
const KEY_ID = "teste-users";
const PUBLIC_KEYS = JSON.stringify({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

describe("usuarios", () => {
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

  const novoUsuario = (over: Record<string, unknown> = {}) => ({
    email: `novo-${Math.random().toString(36).slice(2)}@exemplo.com.br`,
    name: "Pessoa Nova",
    password: "uma-senha-bem-longa",
    role: "operator",
    ...over,
  });

  const criar = (auth: string, corpo: Record<string, unknown>) =>
    request(h.app.getHttpServer()).post(`${api}/users`).set("Authorization", auth).send(corpo);

  describe("cadastro", () => {
    it("cria e a pessoa passa a aparecer na lista da empresa", async () => {
      const { auth } = await entrar();
      const criado = await criar(auth, novoUsuario({ name: "Maria" })).expect(201);
      expect(criado.body.role).toBe("operator");

      const lista = await request(h.app.getHttpServer())
        .get(`${api}/users`)
        .set("Authorization", auth)
        .expect(200);
      expect(lista.body.items.map((u: { name: string }) => u.name)).toContain("Maria");
      expect(lista.body.total).toBe(2); // o administrador e a nova
    });

    it("a pessoa criada consegue entrar com a senha definida", async () => {
      // Nao basta a linha existir: a senha precisa ter sido gravada como hash
      // utilizavel, e o caminho inteiro do login precisa aceitar a conta nova.
      const { auth } = await entrar();
      const dados = novoUsuario();
      await criar(auth, dados).expect(201);

      await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: dados.email, password: dados.password })
        .expect(200);
    });

    it("recusa e-mail ja vinculado a esta empresa", async () => {
      const { auth } = await entrar();
      const dados = novoUsuario();
      await criar(auth, dados).expect(201);
      await criar(auth, dados).expect(409);
    });

    it("recusa senha curta, com o campo nomeado", async () => {
      const { auth } = await entrar();
      const res = await criar(auth, novoUsuario({ password: "curta" })).expect(400);
      expect(res.body.details.map((d: { field: string }) => d.field)).toContain("password");
    });
  });

  describe("leitura de um usuario", () => {
    it("traz o registro que a tela de edicao precisa, com as filiais", async () => {
      const a = await entrar();
      const [filial] = await withTenantTransaction(h.db, a.user.companyId, (tx) =>
        tx
          .insert(branches)
          .values({ companyId: a.user.companyId, code: "F1", name: "Matriz" })
          .returning(),
      );
      const criado = await criar(a.auth, novoUsuario({ branchIds: [filial!.id] })).expect(201);

      const { body } = await request(h.app.getHttpServer())
        .get(`${api}/users/${criado.body.id}`)
        .set("Authorization", a.auth)
        .expect(200);

      expect(body.email).toBe(criado.body.email);
      expect(body.branchIds).toEqual([filial!.id]);
      // A rota de assentos e declarada antes de `:userId`; se a ordem inverter,
      // `/users/seats` passa a ser lido como identificador e quebra com 400.
      await request(h.app.getHttpServer())
        .get(`${api}/users/seats`)
        .set("Authorization", a.auth)
        .expect(200);
    });
  });

  describe("teto de usuarios da licenca", () => {
    const licenca = (over: Record<string, unknown> = {}) =>
      signLicense(
        {
          license_id: "LIC-USERS",
          installation_id: h.license.code,
          customer: { name: "Cliente", document: "1" },
          billing_model: "subscription",
          edition: "starter",
          modules: [],
          limits: { users: 2, companies: 1, branches: 1 },
          features: {},
          engine: "*",
          issued_at: "2026-01-01T00:00:00Z",
          valid_until: "2099-12-31T23:59:59Z",
          grace_days: 30,
          ...over,
        },
        par.privateKey,
        KEY_ID,
      );

    async function aplicar(auth: string, envelope: string) {
      await request(h.app.getHttpServer())
        .post(`${api}/license/apply`)
        .set("Authorization", auth)
        .send({ license: envelope })
        .expect(200);
    }

    it("impede criar acima do teto, e diz o que fazer", async () => {
      const { auth } = await entrar("owner");
      await aplicar(auth, licenca()); // teto 2; ja existe 1 (o owner)

      await criar(auth, novoUsuario()).expect(201); // 2 de 2
      const res = await criar(auth, novoUsuario()).expect(400);
      expect(res.body.message).toContain("2 usuário(s) ativo(s)");
      expect(res.body.message).toContain("Nenhum usuário existente será desativado");
    });

    it("NUNCA desativa alguem para abrir espaco", async () => {
      // LICENSING.md 7. Desligar um usuario existente para acomodar um novo
      // tiraria alguem do trabalho no meio do expediente.
      const { auth, user } = await entrar("owner");
      await aplicar(auth, licenca());
      await criar(auth, novoUsuario()).expect(201);
      await criar(auth, novoUsuario()).expect(400);

      const ativos = await h.db.select().from(users).where(eq(users.isActive, true));
      expect(ativos).toHaveLength(2);
      expect(ativos.some((u) => u.id === user.userId)).toBe(true);
    });

    it("desativar libera assento, e reativar volta a consumir", async () => {
      const { auth } = await entrar("owner");
      await aplicar(auth, licenca());
      const criado = await criar(auth, novoUsuario()).expect(201);

      await request(h.app.getHttpServer())
        .patch(`${api}/users/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ isActive: false })
        .expect(200);

      const outro = await criar(auth, novoUsuario()).expect(201);
      expect(outro.body.id).toBeTypeOf("string");

      // O assento voltou a ficar cheio: reativar o primeiro deve ser recusado.
      const res = await request(h.app.getHttpServer())
        .patch(`${api}/users/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ isActive: true })
        .expect(400);
      expect(res.body.message).toContain("excederia o limite");
    });

    it("vincular quem JA existe a outra empresa nao paga assento", async () => {
      // O teto conta usuarios ATIVOS da INSTALACAO, e um vinculo novo nao cria
      // usuario. Conferir o teto antes de saber disso bloqueava, numa
      // instalacao no limite, o contador que atende tres lojas da mesma rede -
      // uma recusa que nenhuma regra comercial pedia.
      const a = await entrar("owner");
      const b = await seedUser(h.db); // pessoa de OUTRA empresa, ja ativa

      // Teto 2, e a instalacao ja tem 2 usuarios ativos.
      await aplicar(a.auth, licenca());
      await criar(a.auth, novoUsuario()).expect(400);

      // Dar a essa pessoa acesso a esta empresa nao cria usuario nenhum: e um
      // vinculo, e o assento dela ja esta contado.
      const res = await criar(a.auth, novoUsuario({ email: b.email, name: "Mesma Pessoa" }));
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    });

    it("edicao ilimitada nao tem teto", async () => {
      const { auth } = await entrar("owner");
      await aplicar(
        auth,
        licenca({
          edition: "enterprise",
          limits: { users: null, companies: null, branches: null },
        }),
      );

      const assentos = await request(h.app.getHttpServer())
        .get(`${api}/users/seats`)
        .set("Authorization", auth)
        .expect(200);
      expect(assentos.body.limit).toBeNull();

      for (let i = 0; i < 3; i++) await criar(auth, novoUsuario()).expect(201);
    });
  });

  describe("a resposta do PATCH", () => {
    it("devolve as filiais DEPOIS da mudanca, e nao antes", async () => {
      const a = await entrar();
      const [f1, f2] = await withTenantTransaction(h.db, a.user.companyId, (tx) =>
        tx
          .insert(branches)
          .values([
            { companyId: a.user.companyId, code: "F1", name: "Matriz" },
            { companyId: a.user.companyId, code: "F2", name: "Loja" },
          ])
          .returning(),
      );
      const criado = await criar(a.auth, novoUsuario({ branchIds: [f1!.id] })).expect(201);

      const { body } = await request(h.app.getHttpServer())
        .patch(`${api}/users/${criado.body.id}`)
        .set("Authorization", a.auth)
        .send({ branchIds: [f2!.id] })
        .expect(200);

      // A leitura acontece DENTRO da transacao que acabou de escrever. Numa
      // segunda conexao do pool ela nao enxerga a escrita pendente e devolve o
      // estado anterior - a tela mostraria o vinculo antigo como se fosse o
      // novo, e quem conferisse acharia que o salvamento nao funcionou.
      expect(body.branchIds).toEqual([f2!.id]);

      const relido = await request(h.app.getHttpServer())
        .get(`${api}/users/${criado.body.id}`)
        .set("Authorization", a.auth)
        .expect(200);
      expect(relido.body.branchIds).toEqual([f2!.id]);
    });
  });

  describe("filtro de inativos na query", () => {
    it("`includeInactive=false` NAO traz os inativos", async () => {
      const a = await entrar();
      const criado = await criar(a.auth, novoUsuario()).expect(201);
      await request(h.app.getHttpServer())
        .patch(`${api}/users/${criado.body.id}`)
        .set("Authorization", a.auth)
        .send({ isActive: false })
        .expect(200);

      // `z.coerce.boolean()` aplica `Boolean("false")`, que e `true`: o filtro
      // fazia o oposto do pedido. A interface deste produto omite o parametro,
      // o que escondia o defeito - mas a API e produto, e um integrador que
      // escreva `false` por clareza receberia o contrario.
      const { body } = await request(h.app.getHttpServer())
        .get(`${api}/users?includeInactive=false`)
        .set("Authorization", a.auth)
        .expect(200);

      const ids = body.items.map((u: { id: string }) => u.id);
      expect(ids).not.toContain(criado.body.id);
    });

    it("recusa valor que nao e booleano, em vez de adivinhar", async () => {
      const a = await entrar();
      await request(h.app.getHttpServer())
        .get(`${api}/users?includeInactive=talvez`)
        .set("Authorization", a.auth)
        .expect(400);
    });
  });

  describe("isolamento entre empresas", () => {
    // `users` e `user_company_access` ficam FORA da RLS: aqui o isolamento e da
    // aplicacao, e nao ha segunda barreira para pegar um esquecimento.
    it("a lista traz apenas quem tem vinculo com ESTA empresa", async () => {
      const a = await entrar();
      const b = await seedUser(h.db); // outra empresa

      const lista = await request(h.app.getHttpServer())
        .get(`${api}/users`)
        .set("Authorization", a.auth)
        .expect(200);

      const ids = lista.body.items.map((u: { id: string }) => u.id);
      expect(ids).toContain(a.user.userId);
      expect(ids).not.toContain(b.userId);
    });

    it("ler alguem de OUTRA empresa responde 404, e nao 403", async () => {
      const a = await entrar();
      const b = await seedUser(h.db);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/users/${b.userId}`)
        .set("Authorization", a.auth)
        .expect(404);
      // Nem o e-mail da outra empresa pode vazar pela mensagem.
      expect(JSON.stringify(res.body)).not.toContain(b.email);
    });

    it("alterar alguem de OUTRA empresa responde 404, e nao 403", async () => {
      // 403 confirmaria que a conta existe a quem so chutou o identificador.
      const a = await entrar();
      const b = await seedUser(h.db);

      await request(h.app.getHttpServer())
        .patch(`${api}/users/${b.userId}`)
        .set("Authorization", a.auth)
        .send({ name: "Invadido" })
        .expect(404);

      const [intacto] = await h.db.select().from(users).where(eq(users.id, b.userId));
      expect(intacto!.name).not.toBe("Invadido");
    });

    it("recusa vincular filial de outra empresa", async () => {
      // `user_branch_access` nao tem `company_id`, entao nao ha RLS para
      // recusar: sem esta conferencia bastaria adivinhar um uuid.
      const a = await entrar();
      const b = await seedUser(h.db);
      const [filialDeB] = await withTenantTransaction(h.db, b.companyId, (tx) =>
        tx
          .insert(branches)
          .values({ companyId: b.companyId, code: "B1", name: "Filial de B" })
          .returning(),
      );

      const res = await criar(a.auth, novoUsuario({ branchIds: [filialDeB!.id] })).expect(400);
      expect(res.body.message).toContain("não pertencem a esta empresa");
    });

    it("o mesmo e-mail ganha VINCULO na segunda empresa, sem virar outra conta", async () => {
      // Duplicar a pessoa criaria duas senhas para o mesmo ser humano.
      const a = await entrar();
      const dados = novoUsuario();
      const criado = await criar(a.auth, dados).expect(201);

      const outra = await seedUser(h.db, { role: "admin" });
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: outra.email, password: outra.password })
        .expect(200);

      const segundo = await criar(`Bearer ${body.accessToken}`, dados).expect(201);
      expect(segundo.body.id).toBe(criado.body.id);

      const contas = await h.db.select().from(users).where(eq(users.email, dados.email));
      expect(contas).toHaveLength(1);
      const vinculos = await h.db
        .select()
        .from(userCompanyAccess)
        .where(eq(userCompanyAccess.userId, criado.body.id));
      expect(vinculos).toHaveLength(2);
    });
  });

  describe("desativacao", () => {
    it("derruba a sessao da pessoa na hora, sem esperar o token expirar", async () => {
      const { auth } = await entrar();
      const dados = novoUsuario();
      const criado = await criar(auth, dados).expect(201);

      const entrada = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: dados.email, password: dados.password })
        .expect(200);
      const tokenDela = `Bearer ${entrada.body.accessToken}`;

      await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", tokenDela)
        .expect(200);

      await request(h.app.getHttpServer())
        .patch(`${api}/users/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ isActive: false })
        .expect(200);

      await request(h.app.getHttpServer())
        .get(`${api}/auth/me`)
        .set("Authorization", tokenDela)
        .expect(401);
    });
  });

  describe("permissao", () => {
    it("viewer nao lista, manager lista, e so admin cria", async () => {
      const espectador = await entrar("viewer");
      await request(h.app.getHttpServer())
        .get(`${api}/users`)
        .set("Authorization", espectador.auth)
        .expect(403);

      const gestor = await entrar("manager");
      await request(h.app.getHttpServer())
        .get(`${api}/users`)
        .set("Authorization", gestor.auth)
        .expect(200);
      await criar(gestor.auth, novoUsuario()).expect(403);
    });
  });
});
