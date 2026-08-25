import { describe, expect, it } from "vitest";
import { dataDoExtratoCsv, dataDoOfx, lerCsv, lerOfx, valorDoExtrato } from "./extrato.js";

describe("leitura de extrato bancario", () => {
  describe("valor", () => {
    it("le os dois formatos que existem, decidindo pelo ULTIMO separador", () => {
      // Escolher pelo PRIMEIRO separador erraria por fator de mil em um dos dois.
      expect(valorDoExtrato("1.234,56")).toBe("1234.560000");
      expect(valorDoExtrato("1,234.56")).toBe("1234.560000");
      expect(valorDoExtrato("1234,56")).toBe("1234.560000");
      expect(valorDoExtrato("1234.56")).toBe("1234.560000");
    });

    it("no CSV, tres digitos depois do ponto sao MILHAR", () => {
      // Num extrato brasileiro, "1.234" e mil duzentos e trinta e quatro. Ler
      // como 1,234 transformaria R$ 1.234,00 em R$ 1,23.
      expect(valorDoExtrato("1.234")).toBe("1234.000000");
      expect(valorDoExtrato("1.234.567")).toBe("1234567.000000");
      expect(valorDoExtrato("1,234")).toBe("1234.000000");
    });

    it("no OFX, o ponto e SEMPRE decimal - e a especificacao", () => {
      // La nao ha ambiguidade para resolver, e adivinhar seria inventar uma.
      expect(valorDoExtrato("1.234", true)).toBe("1.234000");
      expect(valorDoExtrato("1234.56", true)).toBe("1234.560000");
      // Virgula no OFX nao e decimal: e separador de milhar, ou lixo.
      expect(valorDoExtrato("1,234", true)).toBe("1234.000000");
    });

    it("o sufixo D e C diz o sinal, e ignora-lo inverteria a transacao", () => {
      expect(valorDoExtrato("1234,56 D")).toBe("-1234.560000");
      expect(valorDoExtrato("1234,56 C")).toBe("1234.560000");
      expect(valorDoExtrato("-1234,56")).toBe("-1234.560000");
    });

    it("recusa o que nao e numero, em vez de devolver zero", () => {
      expect(valorDoExtrato("")).toBeNull();
      expect(valorDoExtrato("saldo")).toBeNull();
    });
  });

  describe("data", () => {
    it("le os tres formatos de OFX que os bancos mandam", () => {
      expect(dataDoOfx("20260815")).toBe("2026-08-15");
      expect(dataDoOfx("20260815120000")).toBe("2026-08-15");
      expect(dataDoOfx("20260815120000[-3:BRT]")).toBe("2026-08-15");
    });

    it("recusa data que passa no formato e nao existe no calendario", () => {
      expect(dataDoOfx("20261345")).toBeNull();
      expect(dataDoOfx("20260231")).toBeNull();
      expect(dataDoOfx("2026")).toBeNull();
    });

    it("le dia/mes/ano e ano-mes-dia no CSV", () => {
      expect(dataDoExtratoCsv("15/08/2026")).toBe("2026-08-15");
      expect(dataDoExtratoCsv("5/8/2026")).toBe("2026-08-05");
      expect(dataDoExtratoCsv("2026-08-15")).toBe("2026-08-15");
    });
  });

  describe("OFX", () => {
    const arquivo = `
OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260815120000[-3:BRT]
<TRNAMT>1500.00
<FITID>202608150001
<MEMO>TED RECEBIDA PADARIA CENTRAL
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260816
<TRNAMT>-230.45
<FITID>202608160002
<NAME>PAGAMENTO FORNECEDOR
</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

    it("le as transacoes mesmo sem as tags fechadas", () => {
      // Nenhum banco brasileiro fecha `<TRNAMT>`. Um parser de XML estrito
      // recusaria o arquivo inteiro.
      const { linhas, erros } = lerOfx(arquivo);
      expect(erros).toEqual([]);
      expect(linhas).toHaveLength(2);
      expect(linhas[0]).toEqual({
        identificador: "202608150001",
        data: "2026-08-15",
        valor: "1500.000000",
        descricao: "TED RECEBIDA PADARIA CENTRAL",
      });
      // Sem `MEMO`, cai no `NAME` - que e o que alguns bancos mandam.
      expect(linhas[1]!.descricao).toBe("PAGAMENTO FORNECEDOR");
      expect(linhas[1]!.valor).toBe("-230.450000");
    });

    it("a transacao sem FITID vira erro, e nao entra na conciliacao", () => {
      // Sem identificador nao ha como evitar duplicar na reimportacao.
      const { linhas, erros } = lerOfx("<STMTTRN><DTPOSTED>20260815<TRNAMT>10.00</STMTTRN>");
      expect(linhas).toHaveLength(0);
      expect(erros[0]!.motivo).toMatch(/FITID/);
    });

    it("a transacao com data impossivel vira erro, e nao vira hoje", () => {
      const { erros } = lerOfx("<STMTTRN><FITID>1<DTPOSTED>20261345<TRNAMT>10.00</STMTTRN>");
      expect(erros[0]!.motivo).toMatch(/data inválida/);
    });
  });

  describe("CSV", () => {
    it("le com as colunas apontadas, e respeita aspas na descricao", () => {
      const csv = [
        "Data;Historico;Valor;Documento",
        '15/08/2026;"TED RECEBIDA; PADARIA";1.500,00;DOC1',
        "16/08/2026;PAGAMENTO;230,45 D;DOC2",
      ].join("\n");

      const { linhas, erros } = lerCsv(csv, {
        data: "Data",
        valor: "Valor",
        descricao: "Historico",
        identificador: "Documento",
      });
      expect(erros).toEqual([]);
      // O `;` dentro das aspas NAO divide a linha.
      expect(linhas[0]!.descricao).toBe("TED RECEBIDA; PADARIA");
      expect(linhas[0]!.valor).toBe("1500.000000");
      expect(linhas[1]!.valor).toBe("-230.450000");
    });

    it("sem coluna de identificador, deriva um de data, valor e descricao", () => {
      const csv = ["Data;Valor;Historico", "15/08/2026;100,00;TED"].join("\n");
      const { linhas } = lerCsv(csv, { data: "Data", valor: "Valor", descricao: "Historico" });
      expect(linhas[0]!.identificador).toBe("2026-08-15|100.000000|TED");
    });

    it("aponta a LINHA de cada erro, e importa o resto", () => {
      const csv = [
        "Data;Valor",
        "15/08/2026;100,00",
        "data ruim;50,00",
        "17/08/2026;nao e numero",
        "18/08/2026;25,00",
      ].join("\n");
      const { linhas, erros } = lerCsv(csv, { data: "Data", valor: "Valor" });
      expect(linhas).toHaveLength(2);
      expect(erros.map((e) => e.linha)).toEqual([3, 4]);
    });

    it("recusa o arquivo quando as colunas apontadas nao existem", () => {
      const { erros } = lerCsv("A;B\n1;2", { data: "Data", valor: "Valor" });
      expect(erros[0]!.motivo).toMatch(/colunas/);
    });
  });
});
