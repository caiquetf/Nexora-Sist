import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SidecarFiscalAdapter } from "./sidecar.adapter";
import type { DocumentoParaTransmitir } from "@nexora/module-fiscal";

/**
 * O ADAPTADOR DO SIDECAR, contra um servidor de verdade.
 *
 * O que se prova aqui e uma coisa so, por todos os caminhos que existem:
 * nenhuma forma de nao-resposta vira "rejeitado". Tempo esgotado, conexao
 * recusada, 500, resposta que nao e JSON, situacao desconhecida - todas voltam
 * como `indeterminado`, porque do outro lado a nota PODE ter sido autorizada.
 *
 * E o defeito classico de integracao fiscal: o codigo le o silencio como
 * falha, alguem manda de novo, e agora ha duas notas para a mesma venda.
 */
describe("o adaptador do sidecar fiscal", () => {
  const originais = { ...process.env };
  let servidor: Server | null = null;

  const DOCUMENTO = {
    chave: "3".repeat(44),
    modelo: "55",
    serie: 1,
    numero: 42,
    ambiente: "2",
    emitidoEm: new Date("2026-03-10T12:00:00Z"),
    codigoNumerico: "12345678",
    emitente: {} as never,
    destinatario: null,
    itens: [],
    totais: {} as never,
  } as unknown as DocumentoParaTransmitir;

  beforeEach(() => {
    process.env.DATABASE_URL = "postgresql://app:senha@localhost:5432/nexora";
    process.env.NODE_ENV = "development";
  });

  afterEach(async () => {
    process.env = { ...originais };
    if (servidor) {
      await new Promise<void>((r) => servidor!.close(() => r()));
      servidor = null;
    }
  });

  /** Sobe um sidecar de mentira que responde o que o caso mandar. */
  async function comSidecar(
    responder: (caminho: string) => { status: number; corpo: string } | "trava",
    timeoutMs = 30_000,
  ): Promise<SidecarFiscalAdapter> {
    servidor = createServer((req, res) => {
      const resposta = responder(req.url ?? "");
      if (resposta === "trava") return; // nunca responde: e o tempo esgotado
      res.writeHead(resposta.status, { "Content-Type": "application/json" });
      res.end(resposta.corpo);
    });
    await new Promise<void>((r) => servidor!.listen(0, "127.0.0.1", r));
    const porta = (servidor!.address() as AddressInfo).port;
    process.env.FISCAL_SIDECAR_URL = `http://127.0.0.1:${porta}`;
    process.env.FISCAL_SIDECAR_TIMEOUT_MS = String(timeoutMs);
    return new SidecarFiscalAdapter();
  }

  describe("a resposta que chega", () => {
    it("autorizado vira autorizado, com protocolo e data", async () => {
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({
          situacao: "autorizado",
          protocolo: "135260000123456",
          chave: "3".repeat(44),
          autorizadoEm: "2026-03-10T12:00:05Z",
          codigo: "100",
          mensagem: "Autorizado o uso da NF-e",
          xml: "<nfeProc/>",
        }),
      }));

      const r = await adaptador.transmitir(DOCUMENTO);
      expect(r.tipo).toBe("autorizado");
      if (r.tipo !== "autorizado") throw new Error("esperava autorizado");
      expect(r.protocolo).toBe("135260000123456");
      expect(r.autorizadoEm.toISOString()).toBe("2026-03-10T12:00:05.000Z");
    });

    it("rejeitado vira rejeitado, com o codigo da SEFAZ", async () => {
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({
          situacao: "rejeitado",
          codigo: "225",
          mensagem: "Falha no schema",
        }),
      }));
      const r = await adaptador.transmitir(DOCUMENTO);
      expect(r).toMatchObject({ tipo: "rejeitado", codigo: "225" });
    });

    it("denegado vira denegado", async () => {
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({ situacao: "denegado", codigo: "302", mensagem: "Irregularidade" }),
      }));
      expect((await adaptador.transmitir(DOCUMENTO)).tipo).toBe("denegado");
    });
  });

  describe("a resposta que NAO chega - nenhuma delas vira rejeitado", () => {
    it("tempo esgotado", async () => {
      const adaptador = await comSidecar(() => "trava", 300);
      const r = await adaptador.transmitir(DOCUMENTO);
      expect(r).toMatchObject({ tipo: "indeterminado" });
      if (r.tipo !== "indeterminado") throw new Error("esperava indeterminado");
      expect(r.motivo).toContain("não respondeu");
    });

    it("500 do sidecar", async () => {
      const adaptador = await comSidecar(() => ({ status: 500, corpo: "{}" }));
      expect((await adaptador.transmitir(DOCUMENTO)).tipo).toBe("indeterminado");
    });

    it("502 do proxy na frente do sidecar", async () => {
      const adaptador = await comSidecar(() => ({ status: 502, corpo: "<html>bad gateway" }));
      expect((await adaptador.transmitir(DOCUMENTO)).tipo).toBe("indeterminado");
    });

    it("resposta que nao e JSON", async () => {
      const adaptador = await comSidecar(() => ({ status: 200, corpo: "isto nao e json" }));
      expect((await adaptador.transmitir(DOCUMENTO)).tipo).toBe("indeterminado");
    });

    it("situacao que este adaptador nao conhece", async () => {
      // Tratar como rejeicao seria AFIRMAR que a nota nao passou, e nao
      // sabemos disso: o sidecar pode ter aprendido uma resposta nova.
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({ situacao: "em_contingencia" }),
      }));
      expect((await adaptador.transmitir(DOCUMENTO)).tipo).toBe("indeterminado");
    });

    it("conexao recusada", async () => {
      process.env.FISCAL_SIDECAR_URL = "http://127.0.0.1:1";
      process.env.FISCAL_SIDECAR_TIMEOUT_MS = "2000";
      const adaptador = new SidecarFiscalAdapter();
      expect((await adaptador.transmitir(DOCUMENTO)).tipo).toBe("indeterminado");
    });

    it("sidecar nao configurado - e a frase diz o que fazer", async () => {
      delete process.env.FISCAL_SIDECAR_URL;
      const adaptador = new SidecarFiscalAdapter();
      const r = await adaptador.transmitir(DOCUMENTO);
      expect(r).toMatchObject({ tipo: "indeterminado" });
      if (r.tipo !== "indeterminado") throw new Error("esperava indeterminado");
      expect(r.motivo).toContain("não está configurada");
    });

    it("os eventos seguem a MESMA regra", async () => {
      // Cancelamento e correcao tambem chegam a SEFAZ: um cancelamento que
      // expirou pode ter sido aceito, e reenviar produziria o segundo evento
      // sobre uma nota ja cancelada.
      const adaptador = await comSidecar(() => "trava", 300);
      const pedido = { chave: "3".repeat(44), ambiente: "2" as const };
      expect(
        (await adaptador.cancelar({ ...pedido, protocolo: "1", justificativa: "x".repeat(20) }))
          .tipo,
      ).toBe("indeterminado");
      expect(
        (await adaptador.corrigir({ ...pedido, sequencia: 1, correcao: "x".repeat(20) })).tipo,
      ).toBe("indeterminado");
    });
  });

  describe("a consulta, que e a saida do indeterminado", () => {
    it("devolve a autorizacao que a transmissao nao viu", async () => {
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({
          situacao: "autorizado",
          protocolo: "135260000999",
          autorizadoEm: "2026-03-10T12:00:05Z",
          codigo: "100",
          mensagem: "Autorizado",
          xml: "<nfeProc/>",
        }),
      }));
      const r = await adaptador.consultar("3".repeat(44), "2");
      expect(r).toMatchObject({ tipo: "autorizado", protocolo: "135260000999" });
    });

    it("chave que a SEFAZ nao conhece: a nota nunca chegou", async () => {
      // E a unica resposta que libera transmitir de novo com o mesmo numero.
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({ situacao: "inexistente", codigo: "217", mensagem: "nao consta" }),
      }));
      expect((await adaptador.consultar("3".repeat(44), "2")).tipo).toBe("inexistente");
    });
  });

  describe("a data da autorizacao", () => {
    it("data ilegivel NAO vira 1970", async () => {
      // A epoch atravessaria a comparacao sem reclamar e diria "fora do prazo"
      // no cancelamento de uma nota autorizada agora. O protocolo prova a
      // autorizacao; o instante atual erra por segundos.
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({
          situacao: "autorizado",
          protocolo: "1",
          autorizadoEm: "nao e data",
          xml: "<x/>",
        }),
      }));
      const r = await adaptador.transmitir(DOCUMENTO);
      if (r.tipo !== "autorizado") throw new Error("esperava autorizado");
      expect(r.autorizadoEm.getUTCFullYear()).toBeGreaterThan(2020);
      expect(Math.abs(Date.now() - r.autorizadoEm.getTime())).toBeLessThan(10_000);
    });

    /**
     * `Invalid Date` NAO e o unico jeito de uma data ser de mentira.
     *
     * `new Date("2026-02-30")` nao e invalida: o JavaScript rola o dia
     * excedente e devolve 2 de marco, calado. Um certificado que vencesse num
     * 30 de fevereiro apareceria como valido ate 2 de marco - dois dias de
     * validade que nao existem, no numero que decide se ainda da para emitir.
     */
    it("dia que nao existe no calendario vira NULO, e nao a data rolada", async () => {
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({
          disponivel: true,
          certificadoValidoAte: "2026-02-30T23:59:59Z",
          detalhe: "ok",
        }),
      }));
      const s = await adaptador.saude();
      expect(s.certificadoValidoAte).toBeNull();
    });

    it("na saude, validade ilegivel vira NULO - e nao uma data de mentira", async () => {
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({ disponivel: true, certificadoValidoAte: "??", detalhe: "ok" }),
      }));
      const s = await adaptador.saude();
      expect(s.disponivel).toBe(true);
      expect(s.certificadoValidoAte).toBeNull();
    });

    it("a saude devolve a validade do certificado quando ela e legivel", async () => {
      const adaptador = await comSidecar(() => ({
        status: 200,
        corpo: JSON.stringify({
          disponivel: true,
          certificadoValidoAte: "2027-01-31T23:59:59Z",
          detalhe: "certificado A1 carregado",
        }),
      }));
      const s = await adaptador.saude();
      expect(s.certificadoValidoAte?.toISOString()).toBe("2027-01-31T23:59:59.000Z");
    });

    it("sem sidecar, a saude diz indisponivel em vez de estourar", async () => {
      delete process.env.FISCAL_SIDECAR_URL;
      const s = await new SidecarFiscalAdapter().saude();
      expect(s.disponivel).toBe(false);
      expect(s.detalhe).toContain("não está configurada");
    });
  });
});
