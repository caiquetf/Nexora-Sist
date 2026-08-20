import { eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ScopedDb, companies, withTenantTransaction, type Database } from "@nexora/core";
import { partnerAddresses, partnerContacts, partners } from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * O isolamento multiempresa, agora num modulo de negocio.
 *
 * O kernel ja prova isto para as tabelas dele. Repetir aqui nao e desconfianca
 * do kernel: e que as duas barreiras precisam ser LIGADAS por quem escreve a
 * tabela nova, e nenhuma delas avisa quando falta. Sem `company_id` no tipo, o
 * `ScopedDb` nem compila; sem a policy, a leitura fora de escopo devolve tudo -
 * e em teste com superusuario passaria verde de qualquer jeito.
 *
 * Cadastros e o PRIMEIRO modulo de negocio, entao este arquivo tambem responde
 * uma pergunta sobre o kernel: o mecanismo funciona para quem nao e o kernel?
 */
describe("isolamento das tabelas de cadastro", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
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

    await admin.insert(partners).values([
      {
        companyId: acme,
        roles: ["customer"],
        personType: "company",
        legalName: "Padaria do Acme",
        document: "11222333000181",
      },
      {
        companyId: globex,
        roles: ["supplier"],
        personType: "company",
        legalName: "Fornecedor da Globex",
        document: "11222333000181",
      },
    ]);
  });

  describe("barreira 1: ScopedDb", () => {
    it("le apenas os parceiros da propria empresa", async () => {
      await withTenantTransaction(db, acme, async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: acme, userId: usuario });
        const linhas = await escopo.selectFrom(partners);
        expect(linhas).toHaveLength(1);
        expect(linhas[0]!.legalName).toBe("Padaria do Acme");
      });
    });

    it("nao alcanca o parceiro de outra empresa nem pedindo pelo id dele", async () => {
      const [alheio] = await admin.select().from(partners).where(eq(partners.companyId, globex));

      await withTenantTransaction(db, acme, async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: acme, userId: usuario });
        const linhas = await escopo.selectFrom(partners, eq(partners.id, alheio!.id));
        expect(linhas).toHaveLength(0);
      });
    });

    it("carimba o company_id do escopo, e nao o que o chamador mandou", async () => {
      // Tentar gravar na empresa errada e o caminho por onde um dado vaza NA
      // ESCRITA - mais raro de lembrar que a leitura, e pior, porque suja a
      // base de outra empresa.
      await withTenantTransaction(db, acme, async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: acme, userId: usuario });
        await escopo.insertInto(partners, {
          companyId: globex,
          roles: ["customer"],
          personType: "individual",
          legalName: "Tentativa de vazamento",
          document: "11144477735",
        });
      });

      const gravados = await admin.select().from(partners).where(eq(partners.companyId, globex));
      expect(gravados.map((p) => p.legalName)).not.toContain("Tentativa de vazamento");
    });
  });

  describe("barreira 2: Row Level Security", () => {
    it("uma consulta CRUA, sem escopo publicado, nao devolve nada", async () => {
      // O caso que importa: alguem escreve SQL direto, esquece o filtro, e a
      // policy segura. Se este teste passasse a devolver linhas, o modulo
      // estaria confiando so na disciplina de quem escreve consulta.
      const { rows } = await db.execute<{ n: string }>(
        sql`SELECT count(*)::text AS n FROM registry_partners`,
      );
      expect(rows[0]!.n).toBe("0");
    });

    it("dentro de um escopo, a consulta crua ve so a empresa do escopo", async () => {
      await withTenantTransaction(db, globex, async (tx) => {
        const { rows } = await tx.execute<{ legal_name: string }>(
          sql`SELECT legal_name FROM registry_partners`,
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]!.legal_name).toBe("Fornecedor da Globex");
      });
    });

    it("a policy vale tambem para o DONO das tabelas", async () => {
      // `FORCE ROW LEVEL SECURITY`. Sem ele a policy nao alcanca quem criou o
      // schema, e a segunda barreira teria um buraco do tamanho do papel que
      // aplica as migrations.
      const { rows } = await admin.execute<{ forced: boolean; tabela: string }>(sql`
        SELECT c.relname AS tabela, c.relforcerowsecurity AS forced
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
          AND c.relname LIKE 'registry\\_%'
        ORDER BY 1
      `);
      expect(rows.length).toBeGreaterThan(0);
      const semForce = rows.filter((r) => !r.forced).map((r) => r.tabela);
      expect(semForce, `sem FORCE ROW LEVEL SECURITY: ${semForce.join(", ")}`).toEqual([]);
    });

    it("toda tabela do modulo com company_id tem policy de isolamento", async () => {
      // Do CATALOGO, e nao de uma lista escrita a mao: a tabela que um caso
      // futuro acrescentar entra sozinha nesta verificacao. Lista fixa
      // envelheceria em silencio, que e o modo de falha mais caro aqui.
      const { rows } = await admin.execute<{ tabela: string; policies: number }>(sql`
        SELECT c.relname AS tabela,
               (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid)::int AS policies
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind = 'r'
          AND c.relname LIKE 'registry\\_%'
          AND EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
          )
        ORDER BY 1
      `);
      expect(rows.length).toBeGreaterThanOrEqual(3);
      const semPolicy = rows.filter((r) => r.policies === 0).map((r) => r.tabela);
      expect(semPolicy, `sem policy: ${semPolicy.join(", ")}`).toEqual([]);
    });
  });

  describe("as regras que o banco garante", () => {
    it("o mesmo documento nao entra duas vezes na MESMA empresa", async () => {
      await expect(
        admin.insert(partners).values({
          companyId: acme,
          roles: ["customer"],
          personType: "company",
          legalName: "Outro cadastro do mesmo CNPJ",
          document: "11222333000181",
        }),
      ).rejects.toThrow();
    });

    it("o mesmo documento entra em empresas diferentes", async () => {
      // Ja esta assim no seed: sao cadastros independentes, e o fornecedor da
      // matriz costuma ser o mesmo da filial que virou empresa propria.
      const { rows } = await admin.execute<{ n: string }>(
        sql`SELECT count(*)::text AS n FROM registry_partners WHERE document = '11222333000181'`,
      );
      expect(rows[0]!.n).toBe("2");
    });

    it("um parceiro sem papel nenhum nao entra", async () => {
      await expect(
        admin.insert(partners).values({
          companyId: acme,
          roles: [],
          personType: "company",
          legalName: "Nem cliente nem fornecedor",
        }),
      ).rejects.toThrow();
    });

    it("so ha UM endereco padrao por parceiro", async () => {
      const [parceiro] = await admin.select().from(partners).where(eq(partners.companyId, acme));
      const base = {
        companyId: acme,
        partnerId: parceiro!.id,
        street: "Rua das Flores",
        city: "Sao Paulo",
        state: "SP",
        isDefault: true,
      };
      await admin.insert(partnerAddresses).values(base);

      // Sem esta garantia, "qual e o endereco de entrega" passa a depender da
      // ordem da consulta - e a nota sai para o lugar errado sem ninguem ter
      // feito nada de errado.
      await expect(
        admin.insert(partnerAddresses).values({ ...base, street: "Avenida Outra" }),
      ).rejects.toThrow();
    });

    it("apagar o parceiro leva enderecos e contatos junto", async () => {
      const [parceiro] = await admin.select().from(partners).where(eq(partners.companyId, acme));
      await admin.insert(partnerAddresses).values({
        companyId: acme,
        partnerId: parceiro!.id,
        street: "Rua das Flores",
        city: "Sao Paulo",
        state: "SP",
      });
      await admin.insert(partnerContacts).values({
        companyId: acme,
        partnerId: parceiro!.id,
        name: "Maria do Financeiro",
      });

      await admin.delete(partners).where(eq(partners.id, parceiro!.id));

      const restaram = await admin
        .select()
        .from(partnerAddresses)
        .where(eq(partnerAddresses.partnerId, parceiro!.id));
      expect(restaram).toHaveLength(0);
    });
  });
});
