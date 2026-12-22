import { companyModules } from "@nexora/core";
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Clientes e fornecedores, pela borda HTTP.
 *
 * O primeiro modulo de negocio atravessando a pilha inteira: guard de modulo,
 * guard de permissao, escopo de empresa, RLS e trilha de auditoria. Os casos
 * abaixo cobrem o que so quebra em producao - o gate que deixa passar, o
 * isolamento que vaza, e a validacao que aceita um documento que a SEFAZ vai
 * recusar meses depois.
 */
describe("cadastro de parceiros", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  async function entrar(role: "owner" | "admin" | "manager" | "operator" | "viewer" = "admin") {
    const user = await seedUser(h.db, { role });
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    return { user, auth: `Bearer ${body.accessToken}` };
  }

  /** Liga o modulo direto no banco: ativar pela rota e assunto de outro teste. */
  async function ligarModulo(companyId: string): Promise<void> {
    await h.db.insert(companyModules).values({
      companyId,
      moduleId: "registry",
      isActive: true,
      activatedAt: new Date(),
    });
  }

  const criar = (auth: string, corpo: Record<string, unknown>) =>
    request(h.app.getHttpServer())
      .post(`${api}/registry/partners`)
      .set("Authorization", auth)
      .send(corpo);

  const PADARIA = {
    roles: ["customer"],
    personType: "company",
    legalName: "Padaria Central LTDA",
    tradeName: "Padaria Central",
    document: "11.222.333/0001-81",
  };

  describe("o gate de modulo age no backend", () => {
    it("nega a rota enquanto a empresa nao ativou Cadastros", async () => {
      // O menu nao protege nada - ele e desenhado pelo navegador, e o navegador
      // e do cliente. Quem recusa e o guard. E a resposta e `MODULE_NOT_ACTIVE`,
      // nao uma lista vazia: lista vazia parece cadastro vazio, e manda o
      // operador cadastrar tudo de novo.
      const { auth } = await entrar();
      const res = await request(h.app.getHttpServer())
        .get(`${api}/registry/partners`)
        .set("Authorization", auth)
        .expect(403);
      expect(res.body.code).toBe("MODULE_NOT_ACTIVE");
    });

    it("libera a MESMA rota depois da ativacao, sem reiniciar o processo", async () => {
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      await request(h.app.getHttpServer())
        .get(`${api}/registry/partners`)
        .set("Authorization", auth)
        .expect(200);
    });
  });

  describe("permissao", () => {
    it("quem so consulta nao cria", async () => {
      const { user, auth } = await entrar("viewer");
      await ligarModulo(user.companyId);
      const res = await criar(auth, PADARIA).expect(403);
      expect(res.body.code).toBe("PERMISSION_DENIED");
    });

    it("quem so consulta LE", async () => {
      const { user, auth } = await entrar("viewer");
      await ligarModulo(user.companyId);
      await request(h.app.getHttpServer())
        .get(`${api}/registry/partners`)
        .set("Authorization", auth)
        .expect(200);
    });

    it("operador cria: quem atende o balcao cadastra cliente", async () => {
      // O padrao poe `registry.partner.manage` em `operator` de proposito - o
      // cliente novo chega pelo balcao, e exigir gerente para cadastra-lo
      // pararia a fila.
      const { user, auth } = await entrar("operator");
      await ligarModulo(user.companyId);
      await criar(auth, PADARIA).expect(201);
    });
  });

  describe("documento", () => {
    it("recusa CNPJ com digito verificador trocado, dizendo o campo", async () => {
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const res = await criar(auth, { ...PADARIA, document: "11.222.333/0001-82" }).expect(400);
      expect(res.body.code).toBe("VALIDATION_FAILED");
      expect(res.body.details).toContainEqual(
        expect.objectContaining({ field: "document", message: expect.stringMatching(/CNPJ/) }),
      );
    });

    it("recusa CPF no lugar de CNPJ", async () => {
      // O engano de cadastro mais comum, e passa despercebido porque os dois
      // "parecem numero de documento". So aparece quando a nota e recusada.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      await criar(auth, { ...PADARIA, document: "111.444.777-35" }).expect(400);
    });

    it("aceita o CNPJ ALFANUMERICO", async () => {
      // Vale desde julho de 2026 (IN RFB 2.229/2024). Uma base de cliente vai
      // ter os dois formatos convivendo por anos.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const res = await criar(auth, { ...PADARIA, document: "12.ABC.345/01DE-35" }).expect(201);
      expect(res.body.document).toBe("12ABC34501DE35");
    });

    it("guarda sem pontuacao, para o indice unico valer", async () => {
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const res = await criar(auth, PADARIA).expect(201);
      expect(res.body.document).toBe("11222333000181");
    });

    it("estrangeiro entra sem documento nenhum", async () => {
      // Exigir documento dele obrigaria a inventar um numero falso para
      // conseguir cadastrar - o que se ve em ERP brasileiro, e o que quebra na
      // primeira exportacao.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      await criar(auth, {
        roles: ["supplier"],
        personType: "foreign",
        legalName: "Fornecedor de Portugal, Lda",
      }).expect(201);
    });

    it("recusa o mesmo documento duas vezes na MESMA empresa, nomeando o cadastro existente", async () => {
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      await criar(auth, PADARIA).expect(201);
      const res = await criar(auth, { ...PADARIA, legalName: "Outro nome" }).expect(409);
      expect(res.body.message).toContain("Padaria Central LTDA");
    });
  });

  describe("papeis do parceiro", () => {
    it("recusa parceiro sem papel nenhum", async () => {
      // Nem cliente nem fornecedor nao tem por que estar cadastrado, e viraria
      // lixo que ninguem sabe de onde veio.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      await criar(auth, { ...PADARIA, roles: [] }).expect(400);
    });

    it("o mesmo cadastro e cliente E fornecedor", async () => {
      // A grafica que imprime o talao e compra papel. Duas tabelas obrigariam a
      // cadastra-la duas vezes, com dois enderecos que divergem no primeiro mes.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const res = await criar(auth, { ...PADARIA, roles: ["customer", "supplier"] }).expect(201);
      expect(res.body.roles).toEqual(["customer", "supplier"]);
    });

    it("filtra por papel", async () => {
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      await criar(auth, PADARIA).expect(201);
      await criar(auth, {
        roles: ["supplier"],
        personType: "company",
        legalName: "Moinho Fornecedor S/A",
        document: "12ABC34501DE35",
      }).expect(201);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/registry/partners?role=supplier`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].legalName).toBe("Moinho Fornecedor S/A");
    });

    it("acha o cliente pelo telefone, com ou sem pontuação", async () => {
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      await criar(auth, {
        roles: ["customer"],
        personType: "foreign",
        legalName: "Dona Cleusa",
        phone: "(11) 98765-4321",
      }).expect(201);
      await criar(auth, {
        roles: ["customer"],
        personType: "foreign",
        legalName: "Seu Jorge",
        phone: "(21) 3333-0000",
      }).expect(201);

      for (const termo of ["98765-4321", "987654321", "(11) 98765"]) {
        const res = await request(h.app.getHttpServer())
          .get(`${api}/registry/partners?q=${encodeURIComponent(termo)}`)
          .set("Authorization", auth)
          .expect(200);
        expect(res.body.items.map((p: { legalName: string }) => p.legalName)).toEqual([
          "Dona Cleusa",
        ]);
      }
      // Poucos digitos nao viram busca por telefone: "11" acharia meio cadastro.
      const curto = await request(h.app.getHttpServer())
        .get(`${api}/registry/partners?q=11`)
        .set("Authorization", auth)
        .expect(200);
      expect(curto.body.items).toHaveLength(0);
    });
  });

  /**
   * Isolamento, pela borda HTTP.
   *
   * Estes casos provam que NAO VAZA - nao qual das duas barreiras segurou. E ha
   * uma razao para nao tentarem distinguir: com o papel da aplicacao, remover o
   * `ScopedDb` da consulta nao produz vazamento, produz lista VAZIA. A policy de
   * RLS nega por padrao quando nao ha escopo publicado, entao a segunda barreira
   * cobre a falta da primeira. Uma sabotagem aqui reprova outro caso, nunca
   * este.
   *
   * Quem separa as duas barreiras e `modules/registry/src/__tests__/isolamento.test.ts`,
   * que exercita cada uma isoladamente - e la a sabotagem da policy reprova de
   * verdade.
   */
  describe("isolamento entre empresas", () => {
    it("a lista de uma empresa nao traz o parceiro da outra", async () => {
      const a = await entrar();
      await ligarModulo(a.user.companyId);
      await criar(a.auth, PADARIA).expect(201);

      const b = await entrar();
      await ligarModulo(b.user.companyId);
      const res = await request(h.app.getHttpServer())
        .get(`${api}/registry/partners`)
        .set("Authorization", b.auth)
        .expect(200);
      expect(res.body.items).toHaveLength(0);
      expect(res.body.total).toBe(0);
    });

    it("pedir pelo id do parceiro alheio responde 404, e nao o registro", async () => {
      // 404 e nao 403 de proposito: dizer "existe, mas voce nao pode" confirma
      // a existencia de um cadastro de outra empresa.
      const a = await entrar();
      await ligarModulo(a.user.companyId);
      const criado = await criar(a.auth, PADARIA).expect(201);

      const b = await entrar();
      await ligarModulo(b.user.companyId);
      await request(h.app.getHttpServer())
        .get(`${api}/registry/partners/${criado.body.id}`)
        .set("Authorization", b.auth)
        .expect(404);
    });

    it("o MESMO documento entra em empresas diferentes", async () => {
      // Sao cadastros independentes: o fornecedor da matriz costuma ser o mesmo
      // da filial que virou empresa propria.
      const a = await entrar();
      await ligarModulo(a.user.companyId);
      await criar(a.auth, PADARIA).expect(201);

      const b = await entrar();
      await ligarModulo(b.user.companyId);
      await criar(b.auth, PADARIA).expect(201);
    });
  });

  describe("enderecos e contatos", () => {
    it("guarda endereco e contato junto do parceiro", async () => {
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const res = await criar(auth, {
        ...PADARIA,
        addresses: [
          {
            street: "Rua das Flores",
            number: "100",
            city: "São Paulo",
            state: "sp",
            isDefault: true,
          },
        ],
        contacts: [{ name: "Maria do Financeiro", email: "maria@padaria.com.br" }],
      }).expect(201);

      expect(res.body.addresses).toHaveLength(1);
      // A sigla sobe para maiuscula na borda: "sp" e "SP" sao a mesma UF, e
      // deixar as duas entrarem quebraria qualquer agrupamento por estado.
      expect(res.body.addresses[0].state).toBe("SP");
      expect(res.body.contacts[0].name).toBe("Maria do Financeiro");
    });

    it("recusa dois enderecos padrao", async () => {
      // Sem esta garantia, "qual e o endereco de entrega" passa a depender da
      // ordem da consulta - e a nota sai para o lugar errado sem ninguem ter
      // feito nada de errado.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      await criar(auth, {
        ...PADARIA,
        addresses: [
          { street: "Rua A", city: "São Paulo", state: "SP", isDefault: true },
          { street: "Rua B", city: "São Paulo", state: "SP", isDefault: true },
        ],
      }).expect(400);
    });

    it("editar substitui a lista inteira de enderecos", async () => {
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const criado = await criar(auth, {
        ...PADARIA,
        addresses: [{ street: "Rua Antiga", city: "São Paulo", state: "SP" }],
      }).expect(201);

      const res = await request(h.app.getHttpServer())
        .patch(`${api}/registry/partners/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ addresses: [{ street: "Rua Nova", city: "Campinas", state: "SP" }] })
        .expect(200);

      expect(res.body.addresses).toHaveLength(1);
      expect(res.body.addresses[0].street).toBe("Rua Nova");
    });

    it("mas um PATCH que NAO fala de enderecos nao pode apaga-los", async () => {
      // O defeito que este teste guarda: `base.partial()` do Zod nao remove os
      // `.default()`, entao `{"legalName":"..."}` chegava ao servico como
      // `{legalName, addresses: [], contacts: [], isActive: true}` - e o
      // servico, que grava tudo que nao e `undefined`, apagava endereco e
      // contato de quem so quis corrigir o nome. Pela tela nao aparecia, porque
      // o formulario reenvia o corpo inteiro; pela API, apagava em silencio.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const criado = await criar(auth, {
        ...PADARIA,
        addresses: [{ street: "Rua Antiga", city: "São Paulo", state: "SP" }],
        contacts: [{ name: "Maria do Financeiro" }],
      }).expect(201);

      const res = await request(h.app.getHttpServer())
        .patch(`${api}/registry/partners/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ legalName: "Padaria Central Comercio LTDA" })
        .expect(200);

      expect(res.body.legalName).toBe("Padaria Central Comercio LTDA");
      expect(res.body.addresses).toHaveLength(1);
      expect(res.body.addresses[0].street).toBe("Rua Antiga");
      expect(res.body.contacts).toHaveLength(1);
    });

    it("documento vazio APAGA o documento gravado por engano", async () => {
      // Enquanto vazio virava `undefined`, corrigir um CPF digitado no lugar do
      // CNPJ era impossivel pela tela: a API respondia 200 sem mudar nada.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const criado = await criar(auth, PADARIA).expect(201);
      expect(criado.body.document).toBe("11222333000181");

      const res = await request(h.app.getHttpServer())
        .patch(`${api}/registry/partners/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ document: "" })
        .expect(200);

      expect(res.body.document).toBeNull();
      expect(res.body.legalName).toBe("Padaria Central LTDA");
    });

    it("e uma lista VAZIA continua significando apagar, porque foi pedido", async () => {
      // O outro lado da mesma moeda: ausente e "nao mexa", `[]` e "esvazie".
      // Se a correcao acima tivesse virado "ignore lista vazia", nao haveria
      // como remover o ultimo endereco de um parceiro.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const criado = await criar(auth, {
        ...PADARIA,
        addresses: [{ street: "Rua Antiga", city: "São Paulo", state: "SP" }],
      }).expect(201);

      const res = await request(h.app.getHttpServer())
        .patch(`${api}/registry/partners/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ addresses: [] })
        .expect(200);

      expect(res.body.addresses).toHaveLength(0);
    });
  });

  describe("remocao", () => {
    it("e LOGICA: some da lista e o registro continua", async () => {
      // Cadastro se desativa; movimento se estorna. Apagar de verdade quebraria
      // toda venda e nota que apontam para este parceiro.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const criado = await criar(auth, PADARIA).expect(201);

      await request(h.app.getHttpServer())
        .delete(`${api}/registry/partners/${criado.body.id}`)
        .set("Authorization", auth)
        .expect(204);

      const lista = await request(h.app.getHttpServer())
        .get(`${api}/registry/partners`)
        .set("Authorization", auth)
        .expect(200);
      expect(lista.body.items).toHaveLength(0);

      // Direto no banco, com o papel dono: o registro tem de estar la.
      const { rows } = await h.db.execute<{ n: string }>(
        sql`SELECT count(*)::text AS n FROM registry_partners`,
      );
      expect(rows[0]!.n).toBe("1");
    });

    it("depois de removido, o mesmo documento entra de novo", async () => {
      // O indice unico e parcial em `deleted_at IS NULL`: um parceiro removido
      // nao pode impedir o recadastro do mesmo CNPJ.
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      const criado = await criar(auth, PADARIA).expect(201);
      await request(h.app.getHttpServer())
        .delete(`${api}/registry/partners/${criado.body.id}`)
        .set("Authorization", auth)
        .expect(204);
      await criar(auth, PADARIA).expect(201);
    });
  });

  describe("trilha de auditoria", () => {
    it("registra quem cadastrou, e o que", async () => {
      const { user, auth } = await entrar();
      await ligarModulo(user.companyId);
      await criar(auth, PADARIA).expect(201);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/audit?action=registry.partner.create`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].userId).toBe(user.userId);
      expect(res.body.items[0].entityType).toBe("registry_partner");
    });
  });
});
