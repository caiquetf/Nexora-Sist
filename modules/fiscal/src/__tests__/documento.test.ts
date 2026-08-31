import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, withTenantTransaction, type Database } from "@nexora/core";
import { fiscalDocuments, fiscalEvents, fiscalSeries } from "../schema/fiscal.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * O DOCUMENTO FISCAL no banco.
 *
 * O que se verifica aqui nao e o conteudo da nota: e que a NUMERACAO se
 * defende sozinha. A sequencia sem lacuna e exigencia legal, e nenhuma das
 * garantias abaixo pode depender de a aplicacao lembrar de aplica-la.
 */
describe("o documento fiscal", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let matrizAcme: string;
  let lojaAcme: string;
  let serieAcme: string;
  let serieDaLoja: string;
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

    const filiais = await admin
      .insert(branches)
      .values([
        { companyId: acme, code: "001", name: "Matriz", isHeadquarters: true },
        { companyId: acme, code: "002", name: "Loja Centro" },
      ])
      .returning();
    matrizAcme = filiais[0]!.id;
    lojaAcme = filiais[1]!.id;

    serieAcme = await criarSerie(acme, matrizAcme);
    serieDaLoja = await criarSerie(acme, lojaAcme);
  });

  /**
   * A mensagem que o BANCO deu, e nao o embrulho do driver.
   *
   * O drizzle envolve o erro do PostgreSQL num `Failed query: ...` que carrega
   * a consulta e os parametros; a frase do `RAISE EXCEPTION` fica na causa.
   * Casar contra `error.message` direto passaria a casar com o SQL - e o teste
   * ficaria verde para qualquer falha, inclusive a errada.
   */
  async function motivoDaFalha(promessa: PromiseLike<unknown>): Promise<string> {
    try {
      await promessa;
      return "";
    } catch (erro) {
      const causa = (erro as { cause?: { message?: string } }).cause;
      return causa?.message ?? (erro as Error).message;
    }
  }

  async function criarSerie(companyId: string, branchId: string, serie = 1): Promise<string> {
    const [linha] = await admin
      .insert(fiscalSeries)
      .values({ id: uuidv7(), companyId, branchId, model: "55", series: serie, environment: "2" })
      .returning();
    return linha!.id;
  }

  async function emitir(
    companyId: string,
    branchId: string,
    seriesId: string,
    extra: Partial<typeof fiscalDocuments.$inferInsert> = {},
  ) {
    const [linha] = await admin
      .insert(fiscalDocuments)
      .values({
        id: uuidv7(),
        companyId,
        branchId,
        seriesId,
        model: "55",
        series: 1,
        number: 1,
        environment: "2",
        status: "pendente",
        itemsTotal: "0",
        discountTotal: "0",
        freightTotal: "0",
        insuranceTotal: "0",
        otherTotal: "0",
        icmsBaseTotal: "0",
        icmsTotal: "0",
        icmsStTotal: "0",
        fcpTotal: "0",
        ipiTotal: "0",
        pisTotal: "0",
        cofinsTotal: "0",
        documentTotal: "0",
        ...extra,
      })
      .returning();
    return linha!;
  }

  describe("isolamento", () => {
    it("a nota de uma empresa nao aparece para a outra", async () => {
      await emitir(acme, matrizAcme, serieAcme);

      const daGlobex = await withTenantTransaction(
        db,
        globex,
        (tx) => tx.select().from(fiscalDocuments),
        usuario,
      );
      expect(daGlobex).toHaveLength(0);

      const daAcme = await withTenantTransaction(
        db,
        acme,
        (tx) => tx.select().from(fiscalDocuments),
        usuario,
      );
      expect(daAcme).toHaveLength(1);
    });

    it("sem escopo publicado, a leitura devolve VAZIO - e nao tudo", async () => {
      await emitir(acme, matrizAcme, serieAcme);
      expect(await db.select().from(fiscalDocuments)).toHaveLength(0);
      expect(await db.select().from(fiscalSeries)).toHaveLength(0);
      expect(await db.select().from(fiscalEvents)).toHaveLength(0);
    });

    it("a nota nao pode apontar para serie de OUTRA empresa", async () => {
      // Chave composta (company_id, series_id). Uma FK simples provaria que a
      // serie existe, e nao que ela e desta empresa - e a RLS nao pega, porque
      // a conferencia de FK roda como dono da tabela.
      const [outra] = await admin
        .insert(branches)
        .values({ companyId: globex, code: "001", name: "Matriz", isHeadquarters: true })
        .returning();
      const serieDaGlobex = await criarSerie(globex, outra!.id);
      await expect(emitir(acme, matrizAcme, serieDaGlobex)).rejects.toThrow();
    });
  });

  describe("a numeracao, que a fiscalizacao cobra", () => {
    it("o mesmo numero nao sai duas vezes na mesma serie e filial", async () => {
      await emitir(acme, matrizAcme, serieAcme, { number: 7 });
      await expect(emitir(acme, matrizAcme, serieAcme, { number: 7 })).rejects.toThrow();
    });

    it("a segunda FILIAL comeca do numero 1 sem colidir com a matriz", async () => {
      // O defeito 4.1 do CLAUDE.md, que ja travou cinco series de tres modulos.
      // Aqui seria pior: a filial ficaria sem conseguir emitir - e emitir e
      // faturar.
      await emitir(acme, matrizAcme, serieAcme, { number: 1 });
      await expect(emitir(acme, lojaAcme, serieDaLoja, { number: 1 })).resolves.toBeTruthy();
    });

    it("a nota CANCELADA continua ocupando o numero dela", async () => {
      // Um indice parcial que ignorasse cancelada deixaria o numero ser
      // reemitido, e a SEFAZ recusaria a segunda com um codigo que nao fala de
      // numeracao.
      await emitir(acme, matrizAcme, serieAcme, {
        number: 5,
        status: "cancelado",
        accessKey: "1".repeat(44),
      });
      await expect(emitir(acme, matrizAcme, serieAcme, { number: 5 })).rejects.toThrow();
    });

    it("a nota DENEGADA tambem", async () => {
      await emitir(acme, matrizAcme, serieAcme, { number: 9, status: "denegado" });
      await expect(emitir(acme, matrizAcme, serieAcme, { number: 9 })).rejects.toThrow();
    });

    it("dois RASCUNHOS convivem, porque nenhum tem numero", async () => {
      await expect(
        emitir(acme, matrizAcme, serieAcme, { status: "rascunho", number: null }),
      ).resolves.toBeTruthy();
      await expect(
        emitir(acme, matrizAcme, serieAcme, { status: "rascunho", number: null }),
      ).resolves.toBeTruthy();
    });

    it("o documento numerado NAO pode ser apagado", async () => {
      // A linha e a prova de onde o numero foi parar. Apaga-la abriria a lacuna
      // que a fiscalizacao cobra; quem quer desfazer pede inutilizacao.
      const nota = await emitir(acme, matrizAcme, serieAcme, { number: 3 });
      expect(
        await motivoDaFalha(admin.execute(sql`DELETE FROM fiscal_documents WHERE id = ${nota.id}`)),
      ).toMatch(/inutilize o numero/);
    });

    it("o RASCUNHO pode, porque nunca teve numero", async () => {
      const rascunho = await emitir(acme, matrizAcme, serieAcme, {
        status: "rascunho",
        number: null,
      });
      await expect(
        admin.execute(sql`DELETE FROM fiscal_documents WHERE id = ${rascunho.id}`),
      ).resolves.toBeTruthy();
    });
  });

  describe("o que o banco recusa por definicao", () => {
    it("estado diferente de rascunho exige numero", async () => {
      // Uma nota "autorizada" sem numero nao existe para a SEFAZ, e a tela a
      // mostraria como valida.
      await expect(
        emitir(acme, matrizAcme, serieAcme, { status: "pendente", number: null }),
      ).rejects.toThrow();
    });

    it("rascunho NAO pode ter numero", async () => {
      await expect(
        emitir(acme, matrizAcme, serieAcme, { status: "rascunho", number: 4 }),
      ).rejects.toThrow();
    });

    it("autorizada exige protocolo, data e chave", async () => {
      // Sao os tres campos que PROVAM a autorizacao. Sem eles a nota nao tem
      // como ser comprovada, e a tela mentiria dizendo que esta tudo certo.
      await expect(
        emitir(acme, matrizAcme, serieAcme, { number: 11, status: "autorizado" }),
      ).rejects.toThrow();

      await expect(
        emitir(acme, matrizAcme, serieAcme, {
          number: 12,
          status: "autorizado",
          protocol: "135260000123456",
          authorizedAt: new Date(),
          accessKey: "2".repeat(44),
        }),
      ).resolves.toBeTruthy();
    });

    it.each([
      ["chave curta", { number: 20, accessKey: "123" }],
      ["codigo numerico invalido", { number: 21, numericCode: "abc" }],
      ["situacao inventada", { number: 22, status: "arquivado" as never }],
      ["modelo fora da lista", { number: 23, model: "99" as never }],
      ["ambiente invalido", { number: 24, environment: "3" as never }],
      ["numero zero", { number: 0 }],
      ["origem desconhecida", { number: 25, origin: "importacao" }],
    ])("recusa %s", async (_, extra) => {
      await expect(emitir(acme, matrizAcme, serieAcme, extra)).rejects.toThrow();
    });

    it("a serie nao passa de 999 e o prazo de cancelamento e positivo", async () => {
      await expect(criarSerie(acme, matrizAcme, 1000)).rejects.toThrow();
      await expect(
        admin.insert(fiscalSeries).values({
          id: uuidv7(),
          companyId: acme,
          branchId: matrizAcme,
          model: "55",
          series: 5,
          environment: "1",
          cancelWindowHours: 0,
        }),
      ).rejects.toThrow();
    });

    it("a mesma serie nao se cadastra duas vezes na mesma filial", async () => {
      await expect(criarSerie(acme, matrizAcme, 1)).rejects.toThrow();
      // Mas a MESMA serie existe em outra filial, que e o caso normal.
      await expect(criarSerie(acme, lojaAcme, 7)).resolves.toBeTruthy();
    });
  });

  describe("os eventos, que sao a prova", () => {
    async function registrar(
      documentId: string,
      extra: Partial<typeof fiscalEvents.$inferInsert> = {},
    ) {
      const [linha] = await admin
        .insert(fiscalEvents)
        .values({
          id: uuidv7(),
          companyId: acme,
          documentId,
          kind: "autorizacao",
          protocol: "135260000123456",
          ...extra,
        })
        .returning();
      return linha!;
    }

    it("o evento nao muda e nao some", async () => {
      const nota = await emitir(acme, matrizAcme, serieAcme, { number: 30 });
      const evento = await registrar(nota.id);

      expect(
        await motivoDaFalha(
          admin.execute(sql`UPDATE fiscal_events SET protocol = '1' WHERE id = ${evento.id}`),
        ),
      ).toMatch(/registro do que a SEFAZ respondeu/);
      expect(
        await motivoDaFalha(admin.execute(sql`DELETE FROM fiscal_events WHERE id = ${evento.id}`)),
      ).toMatch(/registro do que a SEFAZ respondeu/);
    });

    it("cancelamento e carta de correcao exigem justificativa de 15 caracteres", async () => {
      // A SEFAZ exige o minimo, e recusar aqui poupa o operador de esperar a
      // resposta para descobrir que escreveu pouco.
      const nota = await emitir(acme, matrizAcme, serieAcme, { number: 31 });
      await expect(registrar(nota.id, { kind: "cancelamento", reason: "erro" })).rejects.toThrow();
      await expect(
        registrar(nota.id, { kind: "cancelamento", reason: "   curto e branco  " }),
      ).rejects.toThrow();
      await expect(
        registrar(nota.id, {
          kind: "cancelamento",
          reason: "Cliente desistiu da compra antes da entrega",
        }),
      ).resolves.toBeTruthy();
    });

    it("a autorizacao nao exige justificativa", async () => {
      const nota = await emitir(acme, matrizAcme, serieAcme, { number: 32 });
      await expect(registrar(nota.id, { kind: "autorizacao" })).resolves.toBeTruthy();
    });

    it("a mesma sequencia do mesmo tipo nao entra duas vezes", async () => {
      // Duas cartas de correcao numero 1 seriam duas versoes do mesmo evento, e
      // a SEFAZ so conhece uma.
      const nota = await emitir(acme, matrizAcme, serieAcme, { number: 33 });
      const carta = {
        kind: "carta_de_correcao" as const,
        reason: "Corrigir o endereco de entrega",
      };
      await registrar(nota.id, { ...carta, sequence: 1 });
      await expect(registrar(nota.id, { ...carta, sequence: 1 })).rejects.toThrow();
      await expect(registrar(nota.id, { ...carta, sequence: 2 })).resolves.toBeTruthy();
    });

    it("evento de nota de OUTRA empresa e recusado", async () => {
      const nota = await emitir(acme, matrizAcme, serieAcme, { number: 34 });
      await expect(
        admin.insert(fiscalEvents).values({
          id: uuidv7(),
          companyId: globex,
          documentId: nota.id,
          kind: "autorizacao",
        }),
      ).rejects.toThrow();
    });
  });
});
