import { describe, expect, it } from "vitest";
import { caminhoInterno, ehSeguro } from "./session";

/**
 * A decisao do `Secure` no cookie.
 *
 * Amarrar `Secure` a `NODE_ENV` e o erro comum, e ele custa caro numa
 * instalacao on-premise: em rede local sobre http puro o cookie simplesmente
 * NAO e gravado, o login parece funcionar e a pessoa volta para a tela de
 * entrada sem mensagem nenhuma. E o pior tipo de defeito para diagnosticar por
 * telefone.
 */
describe("deteccao de conexão segura", () => {
  const pedido = (url: string, headers: Record<string, string> = {}) =>
    new Request(url, { headers });

  it("https direto e seguro", () => {
    expect(ehSeguro(pedido("https://erp.empresa.com.br/session/login"))).toBe(true);
  });

  it("http direto NÃO e seguro - e o cookie precisa ser gravado assim mesmo", () => {
    expect(ehSeguro(pedido("http://192.168.0.10:3000/session/login"))).toBe(false);
  });

  it("atras de proxy, decide pelo cabecalho encaminhado", () => {
    // O Nginx termina o TLS e fala http com o Next: sem ler o cabecalho, toda
    // instalacao com TLS gravaria cookie sem `Secure`.
    expect(
      ehSeguro(pedido("http://web:3000/session/login", { "x-forwarded-proto": "https" })),
    ).toBe(true);
  });

  it("cadeia de proxies: vale o PRIMEIRO, que e o do cliente", () => {
    expect(ehSeguro(pedido("http://web:3000/x", { "x-forwarded-proto": "https, http" }))).toBe(
      true,
    );
    expect(ehSeguro(pedido("http://web:3000/x", { "x-forwarded-proto": "http, https" }))).toBe(
      false,
    );
  });
});

describe("caminho de retorno da renovacao", () => {
  it.each([
    ["/", "/"],
    ["/usuarios", "/usuarios"],
    ["/usuarios?pagina=2&busca=maria", "/usuarios?pagina=2&busca=maria"],
    ["/empresas#filiais", "/empresas#filiais"],
  ])("mantem o caminho interno %s", (entrada, esperado) => {
    expect(caminhoInterno(entrada)).toBe(esperado);
  });

  it.each([
    ["https://malicioso.com/roubo"],
    ["http://malicioso.com"],
    // Relativa a protocolo: comeca com barra e mesmo assim e externa.
    ["//malicioso.com"],
    ["\\\\malicioso.com"],
    ["/\\malicioso.com"],
    ["javascript:alert(document.cookie)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["usuários"],
  ])("recusa %s e volta para a raiz", (entrada) => {
    // Redirecionamento aberto levaria alguem AUTENTICADO a um site alheio, com
    // a aparencia de ter vindo do proprio sistema.
    expect(caminhoInterno(entrada)).toBe("/");
  });

  it("ausencia vira a raiz", () => {
    expect(caminhoInterno(null)).toBe("/");
    expect(caminhoInterno(undefined)).toBe("/");
    expect(caminhoInterno("")).toBe("/");
  });
});
