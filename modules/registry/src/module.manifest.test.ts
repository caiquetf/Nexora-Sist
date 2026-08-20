import { describe, expect, it } from "vitest";
import manifest from "./module.manifest.js";

describe("modulo registry", () => {
  it("tem um manifesto valido", () => {
    // defineModule valida na importacao: se o manifesto estivesse incoerente,
    // este arquivo nem carregaria.
    expect(manifest.id).toBe("registry");
    expect(manifest.name).toBe("Cadastros");
    expect(manifest.permissions.length).toBeGreaterThan(0);
  });

  it("toda entrada de menu carrega uma permissao que o modulo declara", () => {
    // O menu vem do servidor ja filtrado por permissao. Um item apontando para
    // uma permissao inexistente ficaria invisivel para todo mundo, para sempre,
    // sem nenhum erro - ou pior, visivel para todo mundo, dependendo de como o
    // filtro tratasse o desconhecido.
    const declaradas = new Set(manifest.permissions.map((p) => p.key));
    for (const item of manifest.slots?.nav ?? []) {
      expect(declaradas, `${item.key} exige ${item.permission}`).toContain(item.permission);
    }
  });

  it("importar cadastro em massa nao desce abaixo de gerencia", () => {
    // Uma importacao toca milhares de linhas de uma vez, e desfazer nao e
    // clicar - e um caso de restaurar backup. O `floor` impede que um owner
    // conceda isto a um operador ao personalizar a matriz.
    const importar = manifest.permissions.find((p) => p.key === "registry.import.run");
    expect(importar?.floor).toBe("manager");
  });

  it("nao depende de nenhum outro modulo", () => {
    // Cadastros e a base sobre a qual estoque, vendas e financeiro se apoiam.
    // Se um dia ele passar a depender de algo, a ordem de instalacao muda para
    // todo mundo.
    expect(manifest.dependsOn).toEqual([]);
  });
});
