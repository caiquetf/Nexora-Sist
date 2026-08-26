import { branches, companies, userCompanyAccess, users } from "@nexora/core";
import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./app.harness";

const api = "/api/v1";

const payload = {
  company: { legalName: "Acme Industria Ltda", document: "12345678000190" },
  owner: { name: "Ana Souza", email: "ana@acme.com.br", password: "uma-senha-bem-longa" },
  branchName: "Matriz",
};

/**
 * Instalacao inicial.
 *
 * Sem esta rota, uma instalacao nova terminava num sistema em que ninguem
 * conseguia entrar: nao havia caminho para criar o primeiro usuario, e criar
 * usuario exige estar autenticado.
 */
describe("instalacao inicial", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  it("anuncia que a instalacao esta pendente enquanto nao ha usuario", async () => {
    const res = await request(h.app.getHttpServer()).get(`${api}/bootstrap/status`).expect(200);
    expect(res.body.pending).toBe(true);
  });

  it("cria empresa, filial e o primeiro OWNER", async () => {
    const res = await request(h.app.getHttpServer())
      .post(`${api}/bootstrap`)
      .send(payload)
      .expect(201);

    const [empresa] = await h.db
      .select()
      .from(companies)
      .where(eq(companies.id, res.body.companyId));
    expect(empresa!.legalName).toBe("Acme Industria Ltda");

    const [filial] = await h.db.select().from(branches).where(eq(branches.id, res.body.branchId));
    expect(filial!.isHeadquarters).toBe(true);
    expect(filial!.code).toBe("001");

    const [acesso] = await h.db
      .select()
      .from(userCompanyAccess)
      .where(eq(userCompanyAccess.userId, res.body.userId));
    // Owner e nao admin: quem instala precisa editar a matriz de permissoes e
    // cuidar do ciclo de vida da empresa, que sao owner-only.
    expect(acesso!.role).toBe("owner");
  });

  it("a instalacao ja nasce com os modulos contratados LIGADOS", async () => {
    // Instalar um ERP e encontrar um sistema sem funcionalidade nenhuma e um
    // chamado de suporte, nao uma decisao comercial: o cliente ja contratou
    // estes modulos. Antes desta correcao, o menu de uma instalacao nova
    // trazia apenas "Administracao", e nenhuma tela de negocio existia ate
    // alguem descobrir a tela de Modulos e ligar um por um, na ordem certa.
    const res = await request(h.app.getHttpServer())
      .post(`${api}/bootstrap`)
      .send(payload)
      .expect(201);

    const { body: sessao } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: payload.owner.email, password: payload.owner.password })
      .expect(200);
    const auth = `Bearer ${sessao.accessToken}`;

    const modulos = await request(h.app.getHttpServer())
      .get(`${api}/modules`)
      .set("Authorization", auth)
      .expect(200);

    const negocio = modulos.body.filter((m: { licensable: boolean }) => m.licensable);
    expect(negocio.length).toBeGreaterThan(0);
    for (const m of negocio) {
      // A licenca de desenvolvimento cobre tudo, entao tudo entra ligado.
      expect({ id: m.moduleId, ativo: m.activatedAt !== null }).toEqual({
        id: m.moduleId,
        ativo: true,
      });
    }

    // E o menu chega povoado: sem isso o dono entra num ERP vazio.
    const menu = await request(h.app.getHttpServer())
      .get(`${api}/modules/navigation`)
      .set("Authorization", auth)
      .expect(200);
    const grupos = new Set(menu.body.nav.map((i: { group: string }) => i.group));
    expect(grupos.size).toBeGreaterThan(1);

    expect(res.body.companyId).toBeTruthy();
  });

  it("o owner criado entra e opera imediatamente", async () => {
    await request(h.app.getHttpServer()).post(`${api}/bootstrap`).send(payload).expect(201);

    const login = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: payload.owner.email, password: payload.owner.password })
      .expect(200);

    const me = await request(h.app.getHttpServer())
      .get(`${api}/auth/me`)
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .expect(200);
    expect(me.body.role).toBe("owner");
    // A filial criada aparece para ele.
    expect(me.body.branches).toHaveLength(1);

    // E ele alcanca as rotas que exigem permissao de administracao.
    await request(h.app.getHttpServer())
      .get(`${api}/modules`)
      .set("Authorization", `Bearer ${login.body.accessToken}`)
      .expect(200);
  });

  it("a janela se fecha para sempre depois do primeiro usuario", async () => {
    await request(h.app.getHttpServer()).post(`${api}/bootstrap`).send(payload).expect(201);

    const status = await request(h.app.getHttpServer()).get(`${api}/bootstrap/status`).expect(200);
    expect(status.body.pending).toBe(false);

    await request(h.app.getHttpServer())
      .post(`${api}/bootstrap`)
      .send({ ...payload, owner: { ...payload.owner, email: "outro@acme.com.br" } })
      .expect(403);
  });

  it("duas instalacoes simultaneas produzem UMA empresa", async () => {
    // Sem a trava, as duas veriam a tabela vazia e a instalacao nasceria com
    // dois donos que nao sabem um do outro.
    const resultados = await Promise.allSettled([
      request(h.app.getHttpServer()).post(`${api}/bootstrap`).send(payload),
      request(h.app.getHttpServer())
        .post(`${api}/bootstrap`)
        .send({
          ...payload,
          company: { ...payload.company, document: "98765432000110" },
          owner: { ...payload.owner, email: "bea@acme.com.br" },
        }),
    ]);

    const criados = resultados.filter(
      (r) => r.status === "fulfilled" && r.value.status === 201,
    ).length;
    expect(criados).toBe(1);
    expect(await h.db.select().from(companies)).toHaveLength(1);
    expect(await h.db.select().from(users)).toHaveLength(1);
  });

  it("recusa documento e senha fora do formato", async () => {
    await request(h.app.getHttpServer())
      .post(`${api}/bootstrap`)
      .send({ ...payload, company: { ...payload.company, document: "123" } })
      .expect(400);

    await request(h.app.getHttpServer())
      .post(`${api}/bootstrap`)
      .send({ ...payload, owner: { ...payload.owner, password: "curta" } })
      .expect(400);
  });
});
