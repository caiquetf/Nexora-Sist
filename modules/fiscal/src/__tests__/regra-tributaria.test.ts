import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, withTenantTransaction, type Database } from "@nexora/core";
import { fiscalTaxRules } from "../schema/fiscal.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * A REGRA TRIBUTARIA no banco.
 *
 * O calculo erra o numero; a resolucao erra a REGRA INTEIRA - e com um numero
 * que continua plausivel. Por isso o que se verifica aqui nao e "o imposto deu
 * X", e sim que a escolha da regra e determinada, e que o banco impede o
 * estado em que ela deixaria de ser.
 */
describe("a regra tributaria", () => {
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
  });

  async function gravar(
    companyId: string,
    valores: Partial<typeof fiscalTaxRules.$inferInsert> = {},
  ) {
    const [linha] = await admin
      .insert(fiscalTaxRules)
      .values({
        id: uuidv7(),
        companyId,
        icmsSituation: "00",
        icmsRate: "0.18",
        icmsBaseReduction: "0",
        fcpRate: "0",
        icmsStRate: "0",
        mva: "0",
        icmsStBaseReduction: "0",
        ipiRate: "0",
        pisRate: "0",
        cofinsRate: "0",
        ...valores,
      })
      .returning();
    return linha!;
  }

  describe("isolamento", () => {
    it("a regra de uma empresa nao aparece para a outra", async () => {
      await gravar(acme, { ncm: "22030000" });

      const daGlobex = await withTenantTransaction(
        db,
        globex,
        (tx) => tx.select().from(fiscalTaxRules),
        usuario,
      );
      expect(daGlobex).toHaveLength(0);

      const daAcme = await withTenantTransaction(
        db,
        acme,
        (tx) => tx.select().from(fiscalTaxRules),
        usuario,
      );
      expect(daAcme).toHaveLength(1);
    });

    it("sem escopo publicado, a leitura devolve VAZIO - e nao tudo", async () => {
      // O modo de falha que este projeto ja pagou tres vezes: ler tabela
      // protegida FORA de transacao com escopo devolve zero linhas em producao
      // e funciona perfeitamente em teste com superusuario.
      await gravar(acme);
      expect(await db.select().from(fiscalTaxRules)).toHaveLength(0);
    });

    it("gravar para OUTRA empresa de dentro do escopo e recusado", async () => {
      await expect(
        withTenantTransaction(
          db,
          acme,
          (tx) =>
            tx.insert(fiscalTaxRules).values({
              id: uuidv7(),
              companyId: globex,
              icmsSituation: "00",
              icmsRate: "0.18",
              icmsBaseReduction: "0",
              fcpRate: "0",
              icmsStRate: "0",
              mva: "0",
              icmsStBaseReduction: "0",
              ipiRate: "0",
              pisRate: "0",
              cofinsRate: "0",
            }),
          usuario,
        ),
      ).rejects.toThrow();
    });
  });

  describe("a especificidade, mantida pelo banco", () => {
    it("e calculada pelo gatilho de coluna gerada, e nao pela aplicacao", async () => {
      const curinga = await gravar(acme);
      expect(curinga.specificity).toBe(0);

      const porNcm = await gravar(acme, { ncm: "22030000" });
      expect(porNcm.specificity).toBe(8);

      const porNcmEUf = await gravar(acme, { ncm: "22030000", destinationState: "MG" });
      expect(porNcmEUf.specificity).toBe(12);
    });

    it("a aplicacao NAO consegue escrever um peso mentiroso", async () => {
      // Se a aplicacao pudesse escrever, uma rota nova que esquecesse de
      // recalcular deixaria uma regra generica vencendo uma especifica - e o
      // imposto sairia errado, plausivel, para sempre.
      await expect(
        admin.execute(sql`
          INSERT INTO fiscal_tax_rules (id, company_id, icms_situation, specificity)
          VALUES (${uuidv7()}, ${acme}, '00', 99)
        `),
      ).rejects.toThrow();
    });

    it("a precedencia e produto > NCM > UF > perfil > operacao", async () => {
      // Uma ordem TOTAL: qualquer regra com produto vence qualquer regra sem
      // ele, por mais dimensoes que a outra tenha.
      const soProduto = await gravar(acme, { productId: await criarProduto(acme) });
      const tudoMenosProduto = await gravar(acme, {
        ncm: "22030000",
        destinationState: "MG",
        customerProfile: "contribuinte",
        operation: "venda",
      });
      expect(soProduto.specificity).toBeGreaterThan(tudoMenosProduto.specificity);
    });
  });

  describe("o empate, que o banco impede", () => {
    it("duas regras com as MESMAS dimensoes nao entram", async () => {
      await gravar(acme, { ncm: "22030000", destinationState: "MG" });
      await expect(gravar(acme, { ncm: "22030000", destinationState: "MG" })).rejects.toThrow();
    });

    it("duas regras CURINGA tambem nao - e este e o caso que escapa", async () => {
      // O padrao do PostgreSQL trata cada NULO como distinto de qualquer outro,
      // entao um indice unico comum deixaria as duas entrarem. As duas com
      // especificidade zero, empatadas, e o imposto saindo de uma das duas
      // conforme a ordem fisica das linhas - que muda com um VACUUM.
      await gravar(acme);
      await expect(gravar(acme)).rejects.toThrow();
    });

    it("a mesma regra em OUTRA empresa entra normalmente", async () => {
      // A unicidade e por empresa. Sem isso, a segunda empresa da instalacao
      // nao conseguiria cadastrar a propria tabela tributaria.
      await gravar(acme, { ncm: "22030000" });
      await expect(gravar(globex, { ncm: "22030000" })).resolves.toBeTruthy();
    });
  });

  describe("o que o banco recusa por definicao", () => {
    it("aliquota como percentual, e nao como fracao", async () => {
      // 18 no lugar de 0,18 multiplica o imposto por cem e sai como um numero,
      // nao como erro.
      await expect(gravar(acme, { icmsRate: "18" })).rejects.toThrow();
      await expect(gravar(acme, { icmsRate: "-0.1" })).rejects.toThrow();
    });

    it("MVA acima de 100% e legitima; negativa nao", async () => {
      await expect(gravar(acme, { mva: "1.2" })).resolves.toBeTruthy();
      await expect(gravar(acme, { mva: "-0.1", ncm: "22030000" })).rejects.toThrow();
    });

    it("situacao fora das duas tabelas", async () => {
      await expect(gravar(acme, { icmsSituation: "99" })).rejects.toThrow();
      await expect(gravar(acme, { icmsSituation: "777" })).rejects.toThrow();
    });

    it.each([
      ["ncm", "2203000"],
      ["cfop", "4102"],
      ["destinationState", "sp"],
      ["customerProfile", "revendedor"],
      ["operation", "emprestimo"],
    ])("%s invalido", async (campo, valor) => {
      await expect(gravar(acme, { [campo]: valor })).rejects.toThrow();
    });

    it("regra apontando para produto de OUTRA empresa", async () => {
      // A chave composta (company_id, product_id). Uma FK simples provaria que
      // o produto existe, e nao que ele e desta empresa - e a RLS nao pega,
      // porque a conferencia de FK roda como dono da tabela.
      const produtoDaGlobex = await criarProduto(globex);
      await expect(gravar(acme, { productId: produtoDaGlobex })).rejects.toThrow();
      await expect(gravar(acme, { productId: await criarProduto(acme) })).resolves.toBeTruthy();
    });
  });

  /**
   * Um produto de verdade no Cadastros.
   *
   * Por SQL cru, e nao importando o schema de `@nexora/module-registry`: modulo
   * nunca importa outro modulo, e a regra vale tambem para os testes
   * (verificada pelo teste de arquitetura do kernel).
   */
  let sequencia = 0;

  async function criarProduto(companyId: string): Promise<string> {
    // Codigo curto e unico por empresa: `registry_units.code` cabe em seis
    // caracteres, e o cenario cria mais de uma unidade por caso.
    const codigo = `U${(sequencia += 1)}`;
    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${companyId}, ${codigo}, 'Unidade', 0)
    `);
    const id = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text)
      VALUES (${id}, ${companyId}, ${`SKU-${id.slice(0, 8)}`}, 'Produto', ${unidade}, 'produto')
    `);
    return id;
  }
});
