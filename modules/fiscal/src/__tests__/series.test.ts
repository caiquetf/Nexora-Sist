import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, type Database } from "@nexora/core";
import { SeriesService } from "../application/series.service.js";
import type { Ator } from "../application/emissao.service.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * AS SERIES FISCAIS, e o que a rota de configuracao NAO pode deixar mexer.
 *
 * Este arquivo nasceu de uma conferencia de integridade que tentou emitir uma
 * nota e nao conseguiu: nao havia serie, e nao havia como criar uma. O modulo
 * tinha tela, permissao e rota de emissao, e configura-lo exigia escrever no
 * banco a mao.
 *
 * O que os casos protegem nao e a criacao - essa e trivial. E a lista curta do
 * que pode mudar DEPOIS, porque cada campo a mais nessa lista e uma forma de
 * corromper documento ja emitido.
 */
describe("as series fiscais", () => {
  let admin: Database;
  let db: Database;
  let servico: SeriesService;
  let acme: string;
  let globex: string;
  let matriz: string;
  let loja: string;
  let matrizGlobex: string;

  const ator = (companyId: string): Ator => ({ companyId, userId: uuidv7() });

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
    servico = new SeriesService(db);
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

    const filiais = await admin
      .insert(branches)
      .values([
        { companyId: acme, code: "001", name: "Matriz", isHeadquarters: true },
        { companyId: acme, code: "002", name: "Loja Centro" },
        { companyId: globex, code: "001", name: "Matriz", isHeadquarters: true },
      ])
      .returning();
    matriz = filiais[0]!.id;
    loja = filiais[1]!.id;
    matrizGlobex = filiais[2]!.id;
  });

  function serie(over: Partial<Parameters<SeriesService["criar"]>[1]> = {}) {
    return {
      branchId: matriz,
      model: "55" as const,
      series: 1,
      environment: "2" as const,
      cancelWindowHours: 24,
      ...over,
    };
  }

  describe("criar", () => {
    it("cria a serie e ela aparece na listagem", async () => {
      const criada = await servico.criar(ator(acme), serie());
      expect(criada.series).toBe(1);
      const lista = await servico.listar(acme);
      expect(lista.map((s) => s.id)).toEqual([criada.id]);
    });

    /**
     * Uma serie que nascesse em producao emitiria nota com VALOR FISCAL no
     * primeiro teste de quem esta conhecendo o sistema. O padrao do schema e
     * homologacao, e esta rota o respeita.
     */
    it("nasce no ambiente que foi pedido, e homologacao e o padrao do semeador", async () => {
      const criada = await servico.criar(ator(acme), serie({ environment: "2" }));
      expect(criada.environment).toBe("2");
    });

    it("a mesma serie do mesmo modelo na mesma filial nao entra duas vezes", async () => {
      await servico.criar(ator(acme), serie());
      await expect(servico.criar(ator(acme), serie())).rejects.toThrow(/já existe nesta filial/i);
    });

    /**
     * A numeracao e por (empresa, serie, FILIAL): cada filial tem a propria
     * contagem, e todas comecam em 1. Duas filiais com a serie 1 e o
     * comportamento certo, como no talao de notas (CLAUDE.md, defeito 4.1).
     */
    it("a mesma serie em FILIAIS diferentes entra: a numeracao e por filial", async () => {
      await servico.criar(ator(acme), serie({ branchId: matriz }));
      const outra = await servico.criar(ator(acme), serie({ branchId: loja }));
      expect(outra.series).toBe(1);
    });

    it("a mesma serie no mesmo modelo em EMPRESAS diferentes entra", async () => {
      await servico.criar(ator(acme), serie());
      const outra = await servico.criar(ator(globex), serie({ branchId: matrizGlobex }));
      expect(outra.companyId).toBe(globex);
    });

    it("modelos diferentes convivem com o mesmo numero de serie", async () => {
      await servico.criar(ator(acme), serie({ model: "55" }));
      const nfce = await servico.criar(ator(acme), serie({ model: "65" }));
      expect(nfce.model).toBe("65");
    });
  });

  describe("isolamento entre empresas", () => {
    it("uma empresa nao lista a serie da outra", async () => {
      await servico.criar(ator(acme), serie());
      await servico.criar(ator(globex), serie({ branchId: matrizGlobex }));

      const daAcme = await servico.listar(acme);
      expect(daAcme).toHaveLength(1);
      expect(daAcme[0]!.companyId).toBe(acme);
    });

    it("nao da para atualizar a serie de outra empresa", async () => {
      const daGlobex = await servico.criar(ator(globex), serie({ branchId: matrizGlobex }));
      await expect(servico.atualizar(ator(acme), daGlobex.id, { isActive: false })).rejects.toThrow(
        /não encontrada/i,
      );
    });
  });

  describe("atualizar: a lista curta do que pode mudar", () => {
    it("muda o prazo de cancelamento, que vem da UF e nao do software", async () => {
      const criada = await servico.criar(ator(acme), serie());
      const depois = await servico.atualizar(ator(acme), criada.id, { cancelWindowHours: 168 });
      expect(depois.cancelWindowHours).toBe(168);
    });

    it("desativa a serie sem apagar a linha", async () => {
      const criada = await servico.criar(ator(acme), serie());
      const depois = await servico.atualizar(ator(acme), criada.id, { isActive: false });
      expect(depois.isActive).toBe(false);
      // A linha CONTINUA existindo: os documentos emitidos apontam para ela.
      expect(await servico.listar(acme)).toHaveLength(1);
    });

    it("vira a chave para producao", async () => {
      const criada = await servico.criar(ator(acme), serie({ environment: "2" }));
      const depois = await servico.atualizar(ator(acme), criada.id, { environment: "1" });
      expect(depois.environment).toBe("1");
    });

    /**
     * A GARANTIA QUE IMPORTA MAIS NESTE ARQUIVO.
     *
     * Trocar o numero da serie numa linha que ja emitiu faria os documentos
     * antigos apontarem para uma serie que nao e a deles - e a chave de acesso
     * ja gravada, que carrega a serie dentro dela, passaria a discordar do
     * cadastro. O tipo assinado nao aceita o campo; este caso existe para
     * reprovar no dia em que alguem o acrescentar "por conveniencia".
     */
    it("NAO muda o numero da serie nem o modelo", async () => {
      const criada = await servico.criar(ator(acme), serie({ model: "55", series: 1 }));

      // O caminho que alguem tentaria: mandar os campos assim mesmo.
      await servico.atualizar(ator(acme), criada.id, {
        series: 9,
        model: "65",
      } as unknown as { isActive?: boolean });

      const [depois] = await servico.listar(acme);
      expect(depois!.series).toBe(1);
      expect(depois!.model).toBe("55");
    });

    /**
     * O proximo numero nao e coluna desta tabela, e nunca vai ser: a numeracao
     * mora em `document_sequences`, com trava de linha e sem lacuna. Uma rota
     * que o ajustasse seria um botao para abrir buraco na numeracao fiscal - e
     * buraco so e aceito com inutilizacao registrada junto a SEFAZ.
     */
    it("a serie nao guarda o proximo numero: ele nao esta ao alcance de rota nenhuma", async () => {
      const criada = await servico.criar(ator(acme), serie());
      expect(Object.keys(criada)).not.toContain("nextNumber");
      expect(Object.keys(criada)).not.toContain("lastNumber");

      const { rows } = await admin.execute<{ coluna: string }>(sql`
        SELECT column_name AS coluna FROM information_schema.columns
         WHERE table_name = 'fiscal_series'
      `);
      const colunas = rows.map((r) => r.coluna);
      expect(colunas.filter((c) => c.includes("number"))).toEqual([]);
    });

    it("serie inexistente diz que nao foi encontrada, e nao quebra", async () => {
      await expect(servico.atualizar(ator(acme), uuidv7(), { isActive: false })).rejects.toThrow(
        /não encontrada/i,
      );
    });
  });
});
