import { describe, expect, it } from "vitest";
import manifest from "./module.manifest.js";

describe("manifesto do modulo ecommerce", () => {
  it("declara identidade e faixa de kernel", () => {
    expect(manifest.id).toBe("ecommerce");
    expect(manifest.engine).toBeTruthy();
  });

  /**
   * A loja NAO funciona sozinha, e o manifesto precisa dizer isso.
   *
   * Ela publica produto do Cadastros, anuncia saldo do Estoque e o pedido
   * aceito vira documento em Vendas. Ativar a loja numa instalacao sem esses
   * tres nao daria uma loja limitada - daria telas que falham na primeira
   * requisicao, e o erro apareceria como defeito, nao como configuracao.
   */
  it("depende de Cadastros, Estoque e Vendas", () => {
    expect([...manifest.dependsOn].sort()).toEqual(["inventory", "registry", "sales"]);
  });

  it("toda entrada de menu aponta para uma permissao que o manifesto declara", () => {
    const chaves = new Set(manifest.permissions.map((p) => p.key));
    for (const item of manifest.slots?.nav ?? []) {
      expect(chaves).toContain(item.permission);
    }
  });

  /**
   * Piso do que muda o que o mundo ve.
   *
   * Publicar um produto o poe a venda na internet, com preco. Nao e a operacao
   * do dia de quem atende pedido, e um preco errado publicado por engano e
   * visivel para todo mundo antes de alguem daqui perceber.
   */
  it("publicar exige piso mais alto do que atender pedido", () => {
    const publicar = manifest.permissions.find((p) => p.key === "ecommerce.publication.manage");
    const pedido = manifest.permissions.find((p) => p.key === "ecommerce.order.manage");
    expect(publicar?.default).not.toContain("operator");
    expect(pedido?.default).toContain("operator");
  });

  it("nao publica nem escuta evento ainda, e diz isso explicitamente", () => {
    expect(manifest.publishes).toEqual([]);
    expect(manifest.subscribes).toEqual([]);
  });
});
