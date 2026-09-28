import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, type Database } from "@nexora/core";
import { EmissaoService } from "../application/emissao.service.js";
import { RegrasTributariasService } from "../application/regras.service.js";
import type {
  CatalogoParaFiscal,
  EmissorFiscal,
  ParceirosParaFiscal,
  VendasParaFiscal,
} from "../application/ports.js";
import type { ResultadoDaTransmissao, ResultadoDeEvento } from "../domain/transmissao.js";
import type { SituacaoNaSefaz } from "../application/ports.js";
import { fiscalSeries } from "../schema/fiscal.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * A EMISSAO, e a ORDEM em que ela escreve.
 *
 * O que se prova aqui nao e o conteudo da nota - e que, em qualquer ponto onde
 * o processo possa morrer, o estado gravado descreve a realidade de um jeito
 * que permite recuperar. Nenhuma transacao cobre os dois lados: o banco e
 * nosso, a SEFAZ nao.
 */
describe("a emissao", () => {
  let admin: Database;
  let servico: EmissaoService;
  let emissor: EmissorDeMentira;
  let acme: string;
  let matriz: string;
  let serie: string;
  let produto: string;
  let cliente: string;
  const usuario = uuidv7();

  /** Um sidecar controlado pelo caso: cada teste diz o que a SEFAZ responde. */
  class EmissorDeMentira implements EmissorFiscal {
    resposta: ResultadoDaTransmissao = {
      tipo: "autorizado",
      protocolo: "135260000123456",
      chave: "",
      autorizadoEm: new Date(),
      codigo: "100",
      mensagem: "Autorizado o uso da NF-e",
      xml: "<nfeProc/>",
    };
    consulta: SituacaoNaSefaz = { tipo: "indeterminado", motivo: "nao configurado" };
    evento: ResultadoDeEvento = {
      tipo: "aceito",
      protocolo: "999",
      codigo: "135",
      mensagem: "Evento registrado",
      xml: "<evento/>",
    };
    /** O que o sidecar VIU, para o caso conferir a ordem das escritas. */
    situacaoNoBancoAoTransmitir: string | null = null;
    chamadas = 0;

    async transmitir(): Promise<ResultadoDaTransmissao> {
      this.chamadas += 1;
      const { rows } = await admin.execute<{ status: string }>(
        sql`SELECT status FROM fiscal_documents LIMIT 1`,
      );
      this.situacaoNoBancoAoTransmitir = rows[0]?.status ?? null;
      return this.resposta;
    }
    async consultar(): Promise<SituacaoNaSefaz> {
      return this.consulta;
    }
    async cancelar(): Promise<ResultadoDeEvento> {
      return this.evento;
    }
    async corrigir(): Promise<ResultadoDeEvento> {
      return this.evento;
    }
    async inutilizar(): Promise<ResultadoDeEvento> {
      return this.evento;
    }
    async saude() {
      return { disponivel: true, certificadoValidoAte: null, detalhe: "de mentira" };
    }
  }

  /**
   * O desconto do item, que o caso do desconto troca.
   *
   * Vendas grava a linha JA LIQUIDA (`totalDoItem` e `quantidade * preco -
   * desconto`), e e assim que a porta a entrega. O fixture reproduz isso: o
   * `total` desce descontado, e o `desconto` vem ao lado.
   */
  let descontoDoItem = "0";

  const vendas: VendasParaFiscal = {
    async vendaEmitivel(_companyId, saleId) {
      if (saleId === "sem-venda") return null;
      const bruto = 100_000000n;
      const desconto = BigInt(Math.round(Number(descontoDoItem) * 1_000000));
      const liquido = `${(bruto - desconto) / 1_000000n}.${String((bruto - desconto) % 1_000000n).padStart(6, "0")}`;
      return {
        id: saleId,
        branchId: matriz,
        customerId: cliente,
        numero: "PED-1",
        emitidaEm: new Date("2026-03-10T12:00:00Z"),
        itemsTotal: liquido,
        desconto: "0",
        frete: "0",
        total: liquido,
        itens: [
          {
            productId: produto,
            descricao: "Refrigerante lata 350ml",
            unidade: "UN",
            quantidade: "2",
            valorUnitario: "50.00",
            desconto: descontoDoItem,
            total: liquido,
          },
        ],
      };
    },
  };

  const catalogo: CatalogoParaFiscal = {
    async produtos(_companyId, ids) {
      return new Map(
        ids.map((id) => [
          id,
          {
            id,
            sku: "REF-350",
            name: "Refrigerante lata 350ml",
            ncm: "22021000",
            cest: null,
            origem: "0",
            barcode: null,
            unitCode: "UN",
          },
        ]),
      );
    },
  };

  const parceiros: ParceirosParaFiscal = {
    async destinatario(_companyId, partnerId) {
      return {
        id: partnerId,
        nome: "Maria Oliveira",
        documento: "39053344705",
        inscricaoEstadual: null,
        indicadorDeIe: "nao_contribuinte",
        logradouro: "Rua das Flores",
        numero: "10",
        bairro: "Centro",
        codigoMunicipio: "3550308",
        municipio: "Sao Paulo",
        uf: "SP",
        cep: "01310100",
      };
    },
  };

  beforeAll(async () => {
    admin = await bancoAdmin();
    const app = await bancoApp();
    emissor = new EmissorDeMentira();
    const regras = new RegrasTributariasService(app);
    servico = new EmissaoService(app, emissor, vendas, catalogo, parceiros, regras);
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    descontoDoItem = "0";
    await limparTudo(admin);
    emissor = new EmissorDeMentira();
    const app = await bancoApp();
    servico = new EmissaoService(
      app,
      emissor,
      vendas,
      catalogo,
      parceiros,
      new RegrasTributariasService(app),
    );

    const [empresa] = await admin
      .insert(companies)
      .values({ legalName: "Acme Ltda", document: "11222333000181", taxRegime: "3" })
      .returning();
    acme = empresa!.id;

    const [filial] = await admin
      .insert(branches)
      .values({
        companyId: acme,
        code: "001",
        name: "Matriz",
        isHeadquarters: true,
        document: "11222333000181",
        state: "SP",
        cityCode: "3550308",
        city: "Sao Paulo",
        street: "Avenida Paulista",
        number: "1000",
        district: "Bela Vista",
        zipCode: "01310100",
        stateRegistration: "ISENTO",
      })
      .returning();
    matriz = filial!.id;

    const [s] = await admin
      .insert(fiscalSeries)
      .values({
        id: uuidv7(),
        companyId: acme,
        branchId: matriz,
        model: "55",
        series: 1,
        environment: "2",
      })
      .returning();
    serie = s!.id;

    produto = await criarProduto();
    cliente = await criarCliente();

    await new RegrasTributariasService(await bancoApp()).criar(
      { companyId: acme, userId: usuario },
      { icmsSituation: "00", icmsRate: "0.18" },
      "3",
    );
  });

  const ator = () => ({ companyId: acme, userId: usuario });

  async function emitir() {
    const rascunho = await servico.rascunhoDeVenda(ator(), {
      saleId: uuidv7(),
      seriesId: serie,
    });
    return rascunho;
  }

  async function situacao(id: string): Promise<string> {
    const { rows } = await admin.execute<{ status: string }>(
      sql`SELECT status FROM fiscal_documents WHERE id = ${id}`,
    );
    return rows[0]!.status;
  }

  describe("montar o rascunho", () => {
    it("nasce sem numero, com os itens e o imposto calculado", async () => {
      const documento = await emitir();
      expect(documento.situacao).toBe("rascunho");
      expect(documento.numero).toBeNull();

      const detalhe = await servico.detalhe(acme, documento.id);
      expect(detalhe.itens).toHaveLength(1);
      expect(detalhe.itens[0]!.icmsValue).toBe("18.000000");
      expect(detalhe.itens[0]!.cfop).toBe("5102");
    });

    /**
     * O DESCONTO DO ITEM NAO PODE SER SUBTRAIDO DUAS VEZES.
     *
     * Vendas ja entrega a linha liquida - `totalDoItem` e `quantidade * preco -
     * desconto`. Se a emissao passar esse valor como `valorProdutos` E o
     * desconto ao lado, o `montante()` do calculo desconta de novo, e a base
     * sai menor do que a operacao.
     *
     * O defeito nao aparece em lugar nenhum: a SEFAZ AUTORIZA a nota - ela nao
     * recalcula a base a partir da quantidade e do preco -, e a diferenca e
     * cobrada no cruzamento, meses depois, com multa. Todos os casos que
     * existiam aqui usavam desconto zero, onde a conta certa e a errada dao o
     * mesmo numero.
     *
     * Com 100,00 de mercadoria e 10,00 de desconto: a base e 90,00 e o ICMS a
     * 18% e 16,20. Descontando duas vezes, seriam 80,00 e 14,40.
     */
    it("desconta o desconto do item UMA vez, e nao duas", async () => {
      descontoDoItem = "10.00";

      const documento = await emitir();
      const detalhe = await servico.detalhe(acme, documento.id);

      expect(detalhe.itens[0]!.icmsBase).toBe("90.000000");
      expect(detalhe.itens[0]!.icmsValue).toBe("16.200000");
    });

    /**
     * E o mesmo desconto tem de aparecer UMA vez nos totais do documento.
     *
     * No XML, `vProd` e a soma BRUTA das linhas e `vDesc` carrega todo o
     * desconto; a SEFAZ reconfere `vProd - vDesc + frete` contra o total. Com o
     * `vProd` ja liquido e o `vDesc` preenchido, a conta erra pelo valor do
     * desconto - e essa validacao a SEFAZ FAZ: a nota seria rejeitada, com uma
     * mensagem que fala de codigo de validacao e nao de desconto.
     */
    it("os totais do documento fecham: bruto menos desconto da o total", async () => {
      descontoDoItem = "10.00";

      const documento = await emitir();
      const { rows } = await admin.execute<{
        items_total: string;
        discount_total: string;
        document_total: string;
      }>(sql`SELECT items_total, discount_total, document_total
               FROM fiscal_documents WHERE id = ${documento.id}`);

      const totais = rows[0]!;
      expect(totais.items_total).toBe("100.000000");
      expect(totais.discount_total).toBe("10.000000");
      expect(Number(totais.items_total) - Number(totais.discount_total)).toBe(
        Number(totais.document_total),
      );
    });

    it("recusa venda que nao existe ou nao esta concluida", async () => {
      await expect(
        servico.rascunhoDeVenda(ator(), { saleId: "sem-venda", seriesId: serie }),
      ).rejects.toThrow(/Só a venda concluída/);
    });

    it("recusa emitir SEM regra tributaria, em vez de zerar o imposto", async () => {
      // Emitir sem regra sairia com imposto zerado, AUTORIZADO pela SEFAZ, e
      // cobrado do cliente depois. Recusar aqui e a unica saida honesta.
      await admin.execute(sql`DELETE FROM fiscal_tax_rules`);
      await expect(emitir()).rejects.toThrow(/Sem regra tributária/);
    });
  });

  describe("a ordem das escritas, que e o coracao disto", () => {
    it("quando o sidecar e chamado, o banco JA diz transmitido", async () => {
      // Se a ordem fosse "chamar e depois gravar", uma queda entre as duas
      // deixaria o documento em `pendente` com a nota ja autorizada do outro
      // lado - e a proxima tentativa duplicaria.
      const documento = await emitir();
      await servico.transmitir(ator(), documento.id);
      expect(emissor.situacaoNoBancoAoTransmitir).toBe("transmitido");
    });

    /**
     * DUAS TRANSMISSOES DO MESMO DOCUMENTO, e so uma fala com a SEFAZ.
     *
     * O passo 2 gravava `transmitido` filtrando so pelo id. A segunda
     * transmissao escrevia POR CIMA de `autorizado`, retransmitia a mesma
     * chave, recebia duplicidade e gravava `rejeitado` - com a NF-e valida na
     * SEFAZ. A mercadoria saia sem DANFE.
     */
    it("transmissões SIMULTÂNEAS chamam a SEFAZ uma vez só", async () => {
      const documento = await emitir();

      const resultados = await Promise.allSettled([
        servico.transmitir(ator(), documento.id),
        servico.transmitir(ator(), documento.id),
        servico.transmitir(ator(), documento.id),
      ]);

      expect(emissor.chamadas).toBe(1);
      expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      // E o que ficou gravado e o que a SEFAZ disse, e nao o que a
      // retransmissao por cima teria escrito.
      expect(await situacao(documento.id)).toBe("autorizado");
    });

    it("o numero e gravado ANTES da transmissao, e nao volta", async () => {
      const documento = await emitir();
      await servico.transmitir(ator(), documento.id);
      const depois = await servico.detalhe(acme, documento.id);
      expect(depois.numero).toBe(1);
      expect(depois.chave).toMatch(/^[0-9]{44}$/);
    });

    it("SEM RESPOSTA, o documento FICA em transmitido - e nada e afirmado", async () => {
      // O estado que diz "consulte". Marca-lo como rejeitado seria a mentira
      // que autoriza o reenvio.
      const documento = await emitir();
      emissor.resposta = { tipo: "indeterminado", motivo: "tempo esgotado" };
      const r = await servico.transmitir(ator(), documento.id);

      expect(r.situacao).toBe("transmitido");
      expect(r.mensagem).toContain("não transmita de novo");
      expect(await situacao(documento.id)).toBe("transmitido");

      // E nenhum evento foi registrado: nada aconteceu na SEFAZ que se saiba.
      const { rows } = await admin.execute<{ total: string }>(
        sql`SELECT count(*)::text AS total FROM fiscal_events`,
      );
      expect(rows[0]!.total).toBe("0");
    });

    it("autorizada grava protocolo, data, XML e o evento na MESMA transacao", async () => {
      const documento = await emitir();
      await servico.transmitir(ator(), documento.id);

      const detalhe = await servico.detalhe(acme, documento.id);
      expect(detalhe.situacao).toBe("autorizado");
      expect(detalhe.protocolo).toBe("135260000123456");
      expect(detalhe.autorizadoEm).toBeTruthy();
      expect(detalhe.eventos).toHaveLength(1);
      expect(detalhe.eventos[0]!.kind).toBe("autorizacao");
    });

    it("rejeitada volta a ser editavel, com o MESMO numero", async () => {
      const documento = await emitir();
      emissor.resposta = { tipo: "rejeitado", codigo: "225", mensagem: "Falha no schema" };
      const r = await servico.transmitir(ator(), documento.id);

      expect(r.situacao).toBe("rejeitado");
      expect(r.mensagem).toContain("o número da nota é o mesmo");
      const detalhe = await servico.detalhe(acme, documento.id);
      expect(detalhe.editavel).toBe(true);
      expect(detalhe.numero).toBe(1);
    });

    it("retransmitir a rejeitada NAO consome outro numero", async () => {
      // Consumir outro deixaria o anterior sem destino, abrindo lacuna na
      // sequencia - que e o que a fiscalizacao cobra.
      const documento = await emitir();
      emissor.resposta = { tipo: "rejeitado", codigo: "225", mensagem: "erro" };
      await servico.transmitir(ator(), documento.id);

      emissor.resposta = {
        tipo: "autorizado",
        protocolo: "999",
        chave: "",
        autorizadoEm: new Date(),
        codigo: "100",
        mensagem: "ok",
        xml: "<x/>",
      };
      await servico.transmitir(ator(), documento.id);

      const detalhe = await servico.detalhe(acme, documento.id);
      expect(detalhe.numero).toBe(1);
      expect(detalhe.situacao).toBe("autorizado");
    });

    it("duas notas seguidas pegam numeros seguidos", async () => {
      const a = await emitir();
      await servico.transmitir(ator(), a.id);
      const b = await emitir();
      await servico.transmitir(ator(), b.id);
      expect((await servico.detalhe(acme, b.id)).numero).toBe(2);
    });
  });

  describe("a consulta, saida do transmitido", () => {
    it("chave que a SEFAZ nao conhece devolve para pendente, com o mesmo numero", async () => {
      const documento = await emitir();
      emissor.resposta = { tipo: "indeterminado", motivo: "tempo esgotado" };
      await servico.transmitir(ator(), documento.id);

      emissor.consulta = { tipo: "inexistente", codigo: "217", mensagem: "nao consta" };
      const r = await servico.consultar(ator(), documento.id);

      expect(r.situacao).toBe("pendente");
      expect(r.mensagem).toContain("nunca chegou");
      const detalhe = await servico.detalhe(acme, documento.id);
      expect(detalhe.numero).toBe(1);
      // A volta nao registra evento: nada aconteceu na SEFAZ.
      expect(detalhe.eventos).toHaveLength(0);
    });

    it("a consulta acha a autorizacao que a transmissao nao viu", async () => {
      const documento = await emitir();
      emissor.resposta = { tipo: "indeterminado", motivo: "tempo esgotado" };
      await servico.transmitir(ator(), documento.id);

      emissor.consulta = {
        tipo: "autorizado",
        protocolo: "135260000777",
        autorizadoEm: new Date("2026-03-10T12:00:05Z"),
        codigo: "100",
        mensagem: "Autorizado",
        xml: "<nfeProc/>",
      };
      const r = await servico.consultar(ator(), documento.id);
      expect(r.situacao).toBe("autorizado");

      const detalhe = await servico.detalhe(acme, documento.id);
      expect(detalhe.protocolo).toBe("135260000777");
      expect(detalhe.eventos).toHaveLength(1);
    });

    it("consulta sem resposta nao muda nada", async () => {
      const documento = await emitir();
      emissor.resposta = { tipo: "indeterminado", motivo: "x" };
      await servico.transmitir(ator(), documento.id);
      emissor.consulta = { tipo: "indeterminado", motivo: "tambem nao respondeu" };

      const r = await servico.consultar(ator(), documento.id);
      expect(r.situacao).toBe("transmitido");
      expect(await situacao(documento.id)).toBe("transmitido");
    });
  });

  describe("o cancelamento", () => {
    it("cancela dentro do prazo, com justificativa", async () => {
      const documento = await emitir();
      await servico.transmitir(ator(), documento.id);

      const r = await servico.cancelar(
        ator(),
        documento.id,
        "Cliente desistiu da compra antes da entrega",
      );
      expect(r.situacao).toBe("cancelado");

      const detalhe = await servico.detalhe(acme, documento.id);
      expect(detalhe.eventos.map((e) => e.kind)).toEqual(["autorizacao", "cancelamento"]);
    });

    it("fora do prazo da serie, recusa e diz o caminho", async () => {
      const documento = await emitir();
      await servico.transmitir(ator(), documento.id);
      await admin.execute(
        sql`UPDATE fiscal_documents SET authorized_at = now() - interval '48 hours' WHERE id = ${documento.id}`,
      );

      await expect(
        servico.cancelar(ator(), documento.id, "Cliente desistiu da compra antes da entrega"),
      ).rejects.toThrow(/nota de devolução/);
    });

    it("nao cancela o que nao foi autorizado", async () => {
      const documento = await emitir();
      await expect(
        servico.cancelar(ator(), documento.id, "Justificativa suficientemente longa"),
      ).rejects.toThrow(/AUTORIZADA/);
    });

    it("cancelamento SEM RESPOSTA nao marca cancelado", async () => {
      // Um cancelamento que expirou pode ter sido aceito; marcar aqui faria a
      // tela dizer "cancelada" para uma nota que talvez siga valendo.
      const documento = await emitir();
      await servico.transmitir(ator(), documento.id);
      emissor.evento = { tipo: "indeterminado", motivo: "tempo esgotado" };

      const r = await servico.cancelar(ator(), documento.id, "Cliente desistiu da compra hoje");
      expect(r.situacao).toBe("autorizado");
      expect(r.mensagem).toContain("consulte a nota antes de tentar de novo");
      expect(await situacao(documento.id)).toBe("autorizado");
    });
  });

  let sequencia = 0;

  async function criarProduto(): Promise<string> {
    const codigo = `U${(sequencia += 1)}`;
    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${acme}, ${codigo}, 'Unidade', 0)
    `);
    const id = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text, ncm, tax_origin)
      VALUES (${id}, ${acme}, 'REF-350', 'Refrigerante', ${unidade}, 'refrigerante', '22021000', '0')
    `);
    return id;
  }

  async function criarCliente(): Promise<string> {
    const id = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name, document)
      VALUES (${id}, ${acme}, ARRAY['customer'], 'individual', 'Maria Oliveira', '39053344705')
    `);
    return id;
  }
});
