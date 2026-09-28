import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "uuidv7";
import { withTenantTransaction, type Database } from "../persistence/db.js";
import { ScopedDb } from "../persistence/scope.js";
import { branches, companies } from "../tenancy/schema.js";
import { adminDatabase, appDatabase, closeTestDatabases, truncateAll } from "./support.js";

/**
 * CRITERIO DE SAIDA DA FASE 1 (ROADMAP.md).
 *
 * "Dois usuarios de empresas diferentes nao enxergam dado um do outro."
 *
 * Este e o teste que impede o defeito mais caro de um ERP multiempresa. Ele
 * exercita as DUAS barreiras separadamente, porque uma pode ser removida por
 * engano sem que a outra acuse.
 */
describe("isolamento entre empresas", () => {
  /** Papel dono: prepara o cenario, sem RLS atrapalhando o seed. */
  let admin: Database;
  /** Papel da aplicacao: NOSUPERUSER, NOBYPASSRLS - e sobre este que a RLS age. */
  let db: Database;
  let acme: string;
  let globex: string;
  const userA = uuidv7();
  const userB = uuidv7();

  beforeAll(async () => {
    admin = await adminDatabase();
    db = await appDatabase();
  });
  afterAll(closeTestDatabases);

  beforeEach(async () => {
    await truncateAll(admin);
    const inserted = await admin
      .insert(companies)
      .values([
        { legalName: "Acme Ltda", document: "11111111000111" },
        { legalName: "Globex S/A", document: "22222222000122" },
      ])
      .returning();
    acme = inserted[0]!.id;
    globex = inserted[1]!.id;

    await admin.insert(branches).values([
      { companyId: acme, code: "001", name: "Acme Matriz" },
      { companyId: globex, code: "001", name: "Globex Matriz" },
    ]);
  });

  describe("barreira 1: ScopedDb", () => {
    it("le apenas as filiais da propria empresa", async () => {
      await withTenantTransaction(db, acme, async (tx) => {
        const scoped = new ScopedDb(tx, { companyId: acme, userId: userA });
        const rows = await scoped.selectFrom(branches);
        expect(rows).toHaveLength(1);
        expect(rows[0]!.name).toBe("Acme Matriz");
      });
    });

    it("nao alcanca a filial de outra empresa nem pedindo pelo id dela", async () => {
      const [globexBranch] = await admin
        .select()
        .from(branches)
        .where(eq(branches.companyId, globex));

      await withTenantTransaction(db, acme, async (tx) => {
        const scoped = new ScopedDb(tx, { companyId: acme, userId: userA });
        const rows = await scoped.selectFrom(branches, eq(branches.id, globexBranch!.id));
        // O escopo e combinado com a condicao do chamador, nunca substituido.
        expect(rows).toHaveLength(0);
      });
    });

    it("carimba company_id na insercao a partir do escopo, ignorando o que o chamador mandar", async () => {
      await withTenantTransaction(db, acme, async (tx) => {
        const scoped = new ScopedDb(tx, { companyId: acme, userId: userA });
        // Um payload adulterado tentando gravar na empresa alheia.
        await scoped.insertInto(branches, {
          companyId: globex,
          code: "666",
          name: "Injetada",
        });
      });

      const [row] = await admin.select().from(branches).where(eq(branches.code, "666"));
      expect(row!.companyId).toBe(acme);
    });

    it("carimba company_id em CADA linha da insercao em lote", async () => {
      await withTenantTransaction(db, acme, async (tx) => {
        const scoped = new ScopedDb(tx, { companyId: acme, userId: userA });
        await scoped.insertManyInto(branches, [
          { code: "701", name: "Lote 1" },
          // A linha adulterada no meio do lote tambem e carimbada.
          { companyId: globex, code: "702", name: "Lote 2" },
        ]);
        // Lote vazio nao e erro: nao vai ao banco.
        await scoped.insertManyInto(branches, []);
      });

      const linhas = await admin.select().from(branches).where(eq(branches.name, "Lote 2"));
      expect(linhas).toHaveLength(1);
      expect(linhas[0]!.companyId).toBe(acme);
      const [primeira] = await admin.select().from(branches).where(eq(branches.code, "701"));
      expect(primeira!.companyId).toBe(acme);
    });

    it("nao atualiza registro de outra empresa", async () => {
      await withTenantTransaction(db, acme, async (tx) => {
        const scoped = new ScopedDb(tx, { companyId: acme, userId: userA });
        await scoped.update(branches, { name: "Renomeada por Acme" });
      });

      const [globexBranch] = await admin
        .select()
        .from(branches)
        .where(eq(branches.companyId, globex));
      expect(globexBranch!.name).toBe("Globex Matriz");
    });
  });

  describe("barreira 2: Row Level Security", () => {
    it("esconde a filial alheia mesmo em SQL cru, sem passar pelo ScopedDb", async () => {
      await withTenantTransaction(db, globex, async (tx) => {
        // Consulta deliberadamente SEM filtro de empresa - o erro que a RLS
        // existe para cobrir.
        const rows = await tx.select().from(branches);
        expect(rows).toHaveLength(1);
        expect(rows[0]!.companyId).toBe(globex);
      });
    });

    it("recusa gravar na empresa alheia (WITH CHECK)", async () => {
      await expect(
        withTenantTransaction(db, acme, async (tx) => {
          await tx.insert(branches).values({ companyId: globex, code: "999", name: "Invasora" });
        }),
      ).rejects.toThrow();
    });

    it("nao devolve nada quando nenhum escopo foi definido - falha fechada", async () => {
      await db.transaction(async (tx) => {
        // Sem SET LOCAL: nexora_current_company() e NULL e a policy nao casa.
        const rows = await tx.select().from(branches);
        expect(rows).toHaveLength(0);
      });
    });

    it("nao vaza escopo para a transacao seguinte na mesma conexao", async () => {
      await withTenantTransaction(db, acme, async (tx) => {
        expect(await tx.select().from(branches)).toHaveLength(1);
      });
      // SET LOCAL morre com a transacao; a conexao volta limpa para o pool.
      await db.transaction(async (tx) => {
        expect(await tx.select().from(branches)).toHaveLength(0);
      });
    });
  });

  it("dois usuarios de empresas diferentes nao enxergam dado um do outro", async () => {
    const visto = async (companyId: string, userId: string) =>
      withTenantTransaction(db, companyId, async (tx) => {
        const scoped = new ScopedDb(tx, { companyId, userId });
        return (await scoped.selectFrom(branches)).map((b) => b.name);
      });

    expect(await visto(acme, userA)).toEqual(["Acme Matriz"]);
    expect(await visto(globex, userB)).toEqual(["Globex Matriz"]);
  });
});
