import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { companies, type Database } from "@nexora/core";
import { RegrasTributariasService, type EntradaDeRegra } from "../application/regras.service.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * A ESCOLHA da regra.
 *
 * O calculo erra o numero; a resolucao erra a regra inteira, e o numero
 * resultante continua plausivel - ninguem percebe olhando a nota. Por isso os
 * casos aqui verificam a ORDEM da escolha, e nao o valor do imposto.
 */
describe("resolucao da regra tributaria", () => {
  let admin: Database;
  let servico: RegrasTributariasService;
  let acme: string;
  let globex: string;
  const usuario = uuidv7();

  beforeAll(async () => {
    admin = await bancoAdmin();
    servico = new RegrasTributariasService(await bancoApp());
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

  const ator = (companyId: string) => ({ companyId, userId: usuario });

  function regra(over: Partial<EntradaDeRegra> = {}): EntradaDeRegra {
    return { icmsSituation: "00", icmsRate: "0.18", ...over };
  }

  it("sem regra nenhuma, devolve null - e nao um imposto zerado", async () => {
    // A diferenca importa: `null` e "esta empresa nao configurou", que a
    // emissao recusa dizendo isso. Uma regra zerada emitiria a nota SEM
    // imposto, autorizada, e o erro so apareceria na apuracao.
    expect(await servico.resolver(acme, { ncm: "22030000" })).toBeNull();
  });

  it("a regra curinga vale para tudo", async () => {
    await servico.criar(ator(acme), regra({ icmsRate: "0.12" }), "3");
    const achada = await servico.resolver(acme, {
      ncm: "22030000",
      destinationState: "MG",
      operation: "venda",
    });
    expect(achada?.aliquotaIcms).toBe("0.1200000000");
  });

  it("a mais especifica vence a curinga", async () => {
    await servico.criar(ator(acme), regra({ icmsRate: "0.12" }), "3");
    await servico.criar(ator(acme), regra({ ncm: "22030000", icmsRate: "0.25" }), "3");

    expect((await servico.resolver(acme, { ncm: "22030000" }))?.aliquotaIcms).toBe("0.2500000000");
    // E o NCM que nao tem regra propria continua caindo na curinga.
    expect((await servico.resolver(acme, { ncm: "99999999" }))?.aliquotaIcms).toBe("0.1200000000");
  });

  it("o produto vence o NCM, e o NCM vence a UF", async () => {
    const produto = await criarProduto(acme);
    await servico.criar(ator(acme), regra({ destinationState: "MG", icmsRate: "0.04" }), "3");
    await servico.criar(ator(acme), regra({ ncm: "22030000", icmsRate: "0.07" }), "3");
    await servico.criar(ator(acme), regra({ productId: produto, icmsRate: "0.25" }), "3");

    expect(
      (
        await servico.resolver(acme, {
          productId: produto,
          ncm: "22030000",
          destinationState: "MG",
        })
      )?.aliquotaIcms,
    ).toBe("0.2500000000");

    expect(
      (await servico.resolver(acme, { ncm: "22030000", destinationState: "MG" }))?.aliquotaIcms,
    ).toBe("0.0700000000");

    expect((await servico.resolver(acme, { destinationState: "MG" }))?.aliquotaIcms).toBe(
      "0.0400000000",
    );
  });

  it("uma regra com dimensao que NAO casa e ignorada", async () => {
    // Regra para MG nao pode valer numa venda para SP: ignorar a dimensao faria
    // a nota sair com a aliquota do estado errado.
    await servico.criar(ator(acme), regra({ destinationState: "MG", icmsRate: "0.04" }), "3");
    expect(await servico.resolver(acme, { destinationState: "SP" })).toBeNull();
  });

  it("a regra da outra empresa e invisivel", async () => {
    await servico.criar(ator(globex), regra({ ncm: "22030000" }), "3");
    expect(await servico.resolver(acme, { ncm: "22030000" })).toBeNull();
  });

  it("acha a regra certa com trezentas cadastradas", async () => {
    // O defeito 3 do CLAUDE.md, que ja apareceu tres vezes neste projeto:
    // buscar uma janela fixa e decidir em JavaScript depois. A regra 287 sumiria
    // e o sistema afirmaria que "nao ha regra para este produto" - afirmar que
    // o dado sumiu e pior do que nao mostra-lo.
    //
    // A decisao esta inteira no SQL, entao o numero de regras nao muda nada.
    for (let i = 0; i < 300; i += 1) {
      await servico.criar(ator(acme), regra({ ncm: String(10000000 + i), icmsRate: "0.01" }), "3");
    }
    await servico.criar(ator(acme), regra({ ncm: "22030000", icmsRate: "0.25" }), "3");

    expect((await servico.resolver(acme, { ncm: "22030000" }))?.aliquotaIcms).toBe("0.2500000000");
  });

  it("recusa a regra duplicada com uma frase, e nao com 500", async () => {
    await servico.criar(ator(acme), regra({ ncm: "22030000" }), "3");
    await expect(servico.criar(ator(acme), regra({ ncm: "22030000" }), "3")).rejects.toThrow(
      /Já existe uma regra/,
    );
  });

  it("recusa CSOSN em empresa de regime normal, dizendo qual tabela usar", async () => {
    await expect(servico.criar(ator(acme), regra({ icmsSituation: "102" }), "3")).rejects.toThrow(
      /CST/,
    );
  });

  it("recusa CST em empresa do Simples", async () => {
    await expect(servico.criar(ator(acme), regra({ icmsSituation: "00" }), "1")).rejects.toThrow(
      /CSOSN/,
    );
  });

  it("a lista vem da mais especifica para a menos", async () => {
    await servico.criar(ator(acme), regra(), "3");
    await servico.criar(ator(acme), regra({ ncm: "22030000", destinationState: "MG" }), "3");
    await servico.criar(ator(acme), regra({ ncm: "22030000" }), "3");

    const lista = await servico.listar(acme);
    expect(lista.map((r) => r.specificity)).toEqual([12, 8, 0]);
  });

  it("editar e excluir so alcancam a propria empresa", async () => {
    const daGlobex = await servico.criar(ator(globex), regra({ ncm: "22030000" }), "3");

    await expect(
      servico.atualizar(ator(acme), daGlobex.id, regra({ ncm: "22030000" }), "3"),
    ).rejects.toThrow(/não encontrada/);
    await expect(servico.excluir(ator(acme), daGlobex.id)).rejects.toThrow(/não encontrada/);

    // E a dona consegue.
    await servico.excluir(ator(globex), daGlobex.id);
    expect(await servico.listar(globex)).toHaveLength(0);
  });

  let sequencia = 0;

  async function criarProduto(companyId: string): Promise<string> {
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
