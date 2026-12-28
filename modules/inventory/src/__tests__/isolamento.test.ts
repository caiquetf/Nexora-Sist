import { eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ScopedDb, branches, companies, withTenantTransaction, type Database } from "@nexora/core";
import { balances, moves, warehouses } from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * As duas barreiras, nas tabelas do Estoque.
 *
 * O kernel prova isto para as tabelas dele, e Cadastros para as dele. Repetir
 * aqui nao e desconfianca: as barreiras precisam ser LIGADAS por quem escreve a
 * tabela nova, e nenhuma delas avisa quando falta. Sem `company_id` no tipo o
 * `ScopedDb` nem compila; sem a policy, a leitura fora de escopo devolve tudo -
 * e um teste rodado como dono do banco passaria verde de qualquer jeito, porque
 * o dono ignora policy em silencio.
 *
 * O saldo merece atencao especial: ele e escrito por GATILHO, e nao pela
 * aplicacao. Um gatilho que gravasse sem `company_id` correto seria um vazamento
 * que nenhuma revisao de codigo da aplicacao encontraria.
 */
describe("isolamento das tabelas de estoque", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let depositoAcme: string;
  let depositoGlobex: string;
  let produtoAcme: string;
  let produtoGlobex: string;
  const usuario = uuidv7();

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    const criadas = await admin
      .insert(companies)
      .values([
        { legalName: "Acme Ltda", document: "11111111000111" },
        { legalName: "Globex S/A", document: "22222222000122" },
      ])
      .returning();
    acme = criadas[0]!.id;
    globex = criadas[1]!.id;

    [depositoAcme, produtoAcme] = await montarEmpresa(acme, "Acme");
    [depositoGlobex, produtoGlobex] = await montarEmpresa(globex, "Globex");
  });

  describe("barreira 1: ScopedDb", () => {
    it("a leitura do deposito so alcanca a empresa do escopo", async () => {
      const daAcme = await withTenantTransaction(
        db,
        acme,
        async (tx) => new ScopedDb(tx, { companyId: acme, userId: usuario }).selectFrom(warehouses),
        usuario,
      );
      expect(daAcme).toHaveLength(1);
      expect((daAcme[0] as typeof warehouses.$inferSelect).id).toBe(depositoAcme);
    });

    it("gravar movimento com o id de outra empresa e recusado", async () => {
      // O `ScopedDb` carimba o `company_id` do escopo; a policy confere o que
      // foi carimbado. Este caso tenta o caminho que um defeito de codigo
      // produziria: escrever no deposito da outra empresa.
      await expect(
        withTenantTransaction(
          db,
          acme,
          (tx) =>
            new ScopedDb(tx, { companyId: acme, userId: usuario }).insertInto(moves, {
              id: uuidv7(),
              // Deposito e produto da GLOBEX, escopo da ACME.
              warehouseId: depositoGlobex,
              productId: produtoGlobex,
              kind: "in",
              quantity: "1",
              occurredAt: new Date(),
              createdAt: new Date(),
            }),
          usuario,
        ),
      ).rejects.toThrow();
    });
  });

  describe("barreira 2: Row Level Security", () => {
    it("o livro de uma empresa nao aparece para a outra", async () => {
      await lancar(acme, depositoAcme, produtoAcme, "10");
      await lancar(globex, depositoGlobex, produtoGlobex, "70");

      const daAcme = await withTenantTransaction(
        db,
        acme,
        (tx) => tx.select().from(moves),
        usuario,
      );
      expect(daAcme).toHaveLength(1);
      expect(daAcme[0]!.quantity).toBe("10.000000");
    });

    it("o SALDO tambem nao - e ele e escrito por gatilho, nao pela aplicacao", async () => {
      await lancar(acme, depositoAcme, produtoAcme, "10");
      await lancar(globex, depositoGlobex, produtoGlobex, "70");

      const daGlobex = await withTenantTransaction(
        db,
        globex,
        (tx) => tx.select().from(balances),
        usuario,
      );
      expect(daGlobex).toHaveLength(1);
      expect(daGlobex[0]!.quantity).toBe("70.000000");
    });

    it("sem escopo publicado, a leitura nao devolve nada - e nao devolve tudo", async () => {
      // O modo de falha que a policy impede e este: uma consulta que escapou do
      // `withTenantTransaction` devolvendo o banco inteiro. Com a policy, ela
      // devolve VAZIO, que e ruim de outro jeito - mas nao vaza.
      await lancar(acme, depositoAcme, produtoAcme, "10");
      const semEscopo = await db.select().from(moves);
      expect(semEscopo).toHaveLength(0);
    });
  });

  describe("as regras que o banco garante", () => {
    it("quantidade zero ou negativa nao entra no livro", async () => {
      // Zero nao e movimento: seria uma linha no historico que nao explica nada
      // e ainda assim precisa ser lida por quem procura a divergencia.
      await expect(lancar(acme, depositoAcme, produtoAcme, "0")).rejects.toThrow();
      await expect(lancar(acme, depositoAcme, produtoAcme, "-5")).rejects.toThrow();
    });

    it("tipo de movimento fora da lista nao entra", async () => {
      await expect(
        admin.insert(moves).values({
          id: uuidv7(),
          companyId: acme,
          warehouseId: depositoAcme,
          productId: produtoAcme,
          kind: "sumiu",
          quantity: "1",
          occurredAt: new Date(),
          createdAt: new Date(),
        }),
      ).rejects.toThrow();
    });

    it("dois depositos padrao na mesma filial nao entram", async () => {
      // Sem esta garantia, "de onde sai a mercadoria" passa a depender da ordem
      // da consulta - e a baixa acontece no deposito errado sem ninguem ter
      // feito nada de errado.
      const [filial] = await admin.select().from(branches).where(eq(branches.companyId, acme));
      await expect(
        admin.insert(warehouses).values({
          id: uuidv7(),
          companyId: acme,
          branchId: filial!.id,
          code: "SEGUNDO",
          name: "Outro padrão",
          isDefault: true,
        }),
      ).rejects.toThrow();
    });
  });

  /** Filial, deposito, unidade e produto de uma empresa. */
  async function montarEmpresa(companyId: string, nome: string): Promise<[string, string]> {
    const [filial] = await admin
      .insert(branches)
      .values({ companyId, code: "001", name: `Matriz ${nome}`, isHeadquarters: true })
      .returning();

    const deposito = uuidv7();
    await admin.insert(warehouses).values({
      id: deposito,
      companyId,
      branchId: filial!.id,
      code: "CD",
      name: `Depósito ${nome}`,
      isDefault: true,
    });

    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${companyId}, 'UNT', 'Unidade', 0)
    `);
    const produto = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text)
      VALUES (${produto}, ${companyId}, 'SKU-1', ${`Produto ${nome}`}, ${unidade}, 'produto')
    `);

    return [deposito, produto];
  }

  async function lancar(
    companyId: string,
    warehouseId: string,
    productId: string,
    quantidade: string,
  ): Promise<void> {
    await admin.insert(moves).values({
      id: uuidv7(),
      companyId,
      warehouseId,
      productId,
      kind: "in",
      quantity: quantidade,
      occurredAt: new Date(),
      createdAt: new Date(),
    });
  }
});
