import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "uuidv7";
import { sql } from "drizzle-orm";
import { companies, motivoDoBanco, withTenantTransaction, type Database } from "@nexora/core";
import { createPriceTableSchema } from "../api/tabelas-de-preco.dto.js";
import {
  TabelasDePrecoService,
  precosParaCliente,
} from "../application/tabelas-de-preco.service.js";
import { partners } from "../schema/partners.js";
import { priceTableItems, priceTables, products, units } from "../schema/products.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * Tabelas de preco: o que o banco recusa e o que o servico resolve.
 *
 * Sempre pelo papel da aplicacao, sujeito a RLS. A metade adversaria grava por
 * SQL direto, pelos caminhos que a aplicacao nao usa: o cliente da Acme
 * apontando para a tabela da Globex, o preco fixo de um produto de outra
 * empresa. A FK simples aprovaria os dois (CLAUDE.md, defeito 1).
 */
describe("tabelas de preco", () => {
  let admin: Database;
  let db: Database;
  let tabelas: TabelasDePrecoService;
  let acme: { companyId: string; userId: string };
  let globex: { companyId: string; userId: string };
  let terco: string;
  let imagem: string;
  let cliente: string;
  let produtoGlobex: string;

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
    tabelas = new TabelasDePrecoService(db);
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    const criadas = await admin
      .insert(companies)
      .values([
        { legalName: "Casa Sao Bento", document: "11111111000111" },
        { legalName: "Globex S/A", document: "22222222000122" },
      ])
      .returning();
    acme = { companyId: criadas[0]!.id, userId: uuidv7() };
    globex = { companyId: criadas[1]!.id, userId: uuidv7() };

    const [ua, ug] = await admin
      .insert(units)
      .values([
        { companyId: acme.companyId, code: "UNT", name: "Unidade" },
        { companyId: globex.companyId, code: "UNT", name: "Unidade" },
      ])
      .returning();
    const prods = await admin
      .insert(products)
      .values([
        {
          companyId: acme.companyId,
          sku: "TER-01",
          name: "Terco",
          unitId: ua!.id,
          salePrice: "29.90",
        },
        {
          companyId: acme.companyId,
          sku: "IMG-30",
          name: "Imagem 30 cm",
          unitId: ua!.id,
          salePrice: "150",
        },
        { companyId: globex.companyId, sku: "X-1", name: "Alheio", unitId: ug!.id, salePrice: "1" },
      ])
      .returning();
    terco = prods[0]!.id;
    imagem = prods[1]!.id;
    produtoGlobex = prods[2]!.id;

    const [p] = await admin
      .insert(partners)
      .values({
        companyId: acme.companyId,
        roles: ["customer"],
        personType: "company",
        legalName: "Paroquia Sao Jose",
      })
      .returning();
    cliente = p!.id;
  });

  const nova = (nome: string, ajuste = "0") =>
    tabelas.create(acme, createPriceTableSchema.parse({ name: nome, adjustmentPercent: ajuste }));

  const precos = (customerId: string) =>
    withTenantTransaction(db, acme.companyId, (tx) =>
      precosParaCliente(
        tx,
        acme.companyId,
        customerId,
        [
          { id: terco, salePrice: "29.900000" },
          { id: imagem, salePrice: "150.000000" },
        ],
        "BRL",
      ),
    );

  describe("o servico", () => {
    it("cria, lista com as contagens, e recusa nome repetido como conflito", async () => {
      const t = await nova("Paroquias", "-10");
      await tabelas.definirItem(acme, t.id, terco, "12");
      await tabelas.definirDoCliente(acme, cliente, t.id);

      const [lida] = await tabelas.list(acme);
      expect(lida).toMatchObject({ name: "Paroquias", itemCount: 1, customerCount: 1 });
      expect(Number(lida!.adjustmentPercent)).toBe(-10);

      await expect(nova("paroquias")).rejects.toMatchObject({ status: 409 });
    });

    it("preco fixo grava, substitui na segunda vez e sai", async () => {
      const t = await nova("Revenda");
      await tabelas.definirItem(acme, t.id, terco, "12");
      const trocado = await tabelas.definirItem(acme, t.id, terco, "11.50");
      expect(trocado.items).toHaveLength(1);
      expect(Number(trocado.items[0]!.price)).toBe(11.5);

      const sem = await tabelas.removerItem(acme, t.id, terco);
      expect(sem.items).toEqual([]);
    });

    it("produto de outra empresa nao entra na tabela: nao encontrado, e nao erro de banco", async () => {
      const t = await nova("Revenda");
      await expect(tabelas.definirItem(acme, t.id, produtoGlobex, "1")).rejects.toMatchObject({
        status: 404,
      });
    });

    it("tabela desativada nao e atribuida a cliente novo", async () => {
      const t = await nova("Antiga");
      await tabelas.update(acme, t.id, { isActive: false });
      await expect(tabelas.definirDoCliente(acme, cliente, t.id)).rejects.toMatchObject({
        status: 400,
      });
    });

    it("regravar a tabela desativada que o cliente ja tem nao e erro", async () => {
      // A tela oferece a tabela atual mesmo desativada; salvar sem mexer nela
      // nao pode virar recusa.
      const t = await nova("Antiga");
      await tabelas.definirDoCliente(acme, cliente, t.id);
      await tabelas.update(acme, t.id, { isActive: false });
      await expect(tabelas.definirDoCliente(acme, cliente, t.id)).resolves.toMatchObject({
        priceTableId: t.id,
      });
    });

    it("a outra empresa nao enxerga a tabela, nem o cliente", async () => {
      const t = await nova("Paroquias");
      expect(await tabelas.list(globex)).toEqual([]);
      await expect(tabelas.get(globex, t.id)).rejects.toMatchObject({ status: 404 });
      await expect(tabelas.definirDoCliente(globex, cliente, null)).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe("o preco para o cliente", () => {
    it("sem tabela, o preco de venda", async () => {
      const p = await precos(cliente);
      expect(p.get(terco)).toBe("29.900000");
    });

    it("ajuste para todos, fixo onde houver; desativada volta ao preco de venda", async () => {
      const t = await nova("Paroquias", "-10");
      await tabelas.definirItem(acme, t.id, terco, "12");
      await tabelas.definirDoCliente(acme, cliente, t.id);

      const com = await precos(cliente);
      expect(Number(com.get(terco))).toBe(12);
      expect(com.get(imagem)).toBe("135.00");

      await tabelas.update(acme, t.id, { isActive: false });
      const sem = await precos(cliente);
      expect(sem.get(terco)).toBe("29.900000");
      expect(sem.get(imagem)).toBe("150.000000");
    });

    it("cliente de volta ao preco de venda quando a tabela e retirada", async () => {
      const t = await nova("Paroquias", "-10");
      await tabelas.definirDoCliente(acme, cliente, t.id);
      await tabelas.definirDoCliente(acme, cliente, null);
      expect((await precos(cliente)).get(imagem)).toBe("150.000000");
    });
  });

  describe("o banco, pelos caminhos que a aplicacao nao usa", () => {
    async function recusa(acao: () => Promise<unknown>, motivo: RegExp): Promise<void> {
      const erro = await acao().then(
        () => null,
        (e: unknown) => e,
      );
      expect(erro, "o banco aceitou o que devia recusar").not.toBeNull();
      expect(motivoDoBanco(erro)).toMatch(motivo);
    }

    it("cliente nao aponta para a tabela de outra empresa", async () => {
      const [alheia] = await admin
        .insert(priceTables)
        .values({ companyId: globex.companyId, name: "Da Globex" })
        .returning();
      // Como dono da tabela, por fora da RLS: e a FK composta que segura.
      await recusa(
        () =>
          admin.execute(
            sql`UPDATE registry_partners SET price_table_id = ${alheia!.id} WHERE id = ${cliente}`,
          ),
        /fk_registry_partner_price_table/,
      );
    });

    it("preco fixo nao aponta para produto de outra empresa", async () => {
      const t = await nova("Revenda");
      await recusa(
        () =>
          admin.insert(priceTableItems).values({
            companyId: acme.companyId,
            tableId: t.id,
            productId: produtoGlobex,
            price: "1",
          }),
        /fk_registry_price_table_item_product/,
      );
    });

    it("ajuste de -100% ou menos e recusado, e preco negativo tambem", async () => {
      await recusa(
        () =>
          admin
            .insert(priceTables)
            .values({ companyId: acme.companyId, name: "Gratis", adjustmentPercent: "-100" }),
        /registry_price_tables_ajuste_check/,
      );
      const t = await nova("Revenda");
      await recusa(
        () =>
          admin.insert(priceTableItems).values({
            companyId: acme.companyId,
            tableId: t.id,
            productId: terco,
            price: "-1",
          }),
        /registry_price_table_items_price_check/,
      );
    });

    it("tabela em uso por cliente nao e apagada de baixo dele", async () => {
      const t = await nova("Paroquias");
      await tabelas.definirDoCliente(acme, cliente, t.id);
      await recusa(
        () => admin.execute(sql`DELETE FROM registry_price_tables WHERE id = ${t.id}`),
        /fk_registry_partner_price_table/,
      );
    });

    it("pela aplicacao, a RLS esconde a tabela da outra empresa", async () => {
      await admin.insert(priceTables).values({ companyId: globex.companyId, name: "Da Globex" });
      const vistas = await withTenantTransaction(db, acme.companyId, (tx) =>
        tx.select().from(priceTables),
      );
      expect(vistas).toEqual([]);
    });
  });
});
