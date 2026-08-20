import { describe, expect, it } from "vitest";
import { defineModule } from "./manifest.js";
import { ModuleResolutionError, resolveModules, satisfiesEngine } from "./registry.js";
import { collectSlots, visibleSlots } from "./slots.js";

const base = { engine: "^0.1.0", version: "1.0.0" };

const mod = (id: string, extra: Record<string, unknown> = {}) =>
  defineModule({ id, name: id, ...base, ...extra });

describe("manifesto", () => {
  it("aceita um manifesto minimo e preenche os padroes", () => {
    const m = mod("sales");
    expect(m.dependsOn).toEqual([]);
    expect(m.licensable).toBe(true);
    expect(m.slots.nav).toEqual([]);
  });

  it("recusa id fora do formato", () => {
    expect(() => mod("Vendas")).toThrow(/minusculas/i);
    expect(() => mod("1sales")).toThrow();
  });

  it("recusa versao que nao e SemVer", () => {
    expect(() => defineModule({ id: "a", name: "A", version: "1", engine: "*" })).toThrow(
      /SemVer/i,
    );
  });

  it("recusa permissao fora do namespace do modulo", () => {
    // Sem esta regra, um modulo poderia declarar "core.permission.manage" e
    // ampliar a propria autoridade sobre a matriz de permissoes.
    expect(() =>
      mod("sales", {
        permissions: [{ key: "core.permission.manage", label: "x", default: ["viewer"] }],
      }),
    ).toThrow(/namespace/i);
  });

  it("recusa permissao com formato invalido", () => {
    expect(() =>
      mod("sales", { permissions: [{ key: "sales.order", label: "x", default: ["viewer"] }] }),
    ).toThrow(/<modulo>\.<recurso>\.<acao>/);
  });

  it("recusa item de menu que exige permissao nao declarada", () => {
    // Um menu apontando para permissao inexistente some para todo mundo, sem
    // erro nenhum - so aparece quando um cliente pergunta pela tela sumida.
    expect(() =>
      mod("sales", {
        slots: {
          nav: [
            {
              group: "Vendas",
              key: "orders",
              href: "/sales",
              label: "Pedidos",
              order: 1,
              permission: "sales.order.view",
            },
          ],
        },
      }),
    ).toThrow(/não declara/i);
  });

  it("aceita item de menu que usa permissao do kernel", () => {
    expect(() =>
      mod("sales", {
        slots: {
          nav: [
            {
              group: "Vendas",
              key: "orders",
              href: "/sales",
              label: "Pedidos",
              order: 1,
              permission: "core.settings.view",
            },
          ],
        },
      }),
    ).not.toThrow();
  });

  it("recusa dependencia de si mesmo e permissao duplicada", () => {
    expect(() => mod("sales", { dependsOn: ["sales"] })).toThrow(/si mesmo/i);
    expect(() =>
      mod("sales", {
        permissions: [
          { key: "sales.a.view", label: "x", default: ["viewer"] },
          { key: "sales.a.view", label: "y", default: ["admin"] },
        ],
      }),
    ).toThrow(/duplicad/i);
  });
});

describe("resolucao de dependencias", () => {
  it("ordena a dependencia antes de quem depende dela", () => {
    const { order } = resolveModules({
      manifests: [
        mod("pos", { dependsOn: ["sales"] }),
        mod("sales", { dependsOn: ["inventory"] }),
        mod("inventory"),
      ],
      engineVersion: "0.1.0",
    });
    expect(order.map((m) => m.id)).toEqual(["inventory", "sales", "pos"]);
  });

  it("e estavel: modulos sem relacao entram sempre na mesma sequencia", () => {
    const entrada = [mod("c"), mod("a"), mod("b")];
    const uma = resolveModules({ manifests: entrada, engineVersion: "0.1.0" });
    const outra = resolveModules({ manifests: [...entrada].reverse(), engineVersion: "0.1.0" });
    expect(uma.order.map((m) => m.id)).toEqual(outra.order.map((m) => m.id));
  });

  it("recusa dependencia ausente, nomeando quem falta", () => {
    expect(() =>
      resolveModules({ manifests: [mod("pos", { dependsOn: ["sales"] })], engineVersion: "0.1.0" }),
    ).toThrow(/depende de "sales"/);
  });

  it("reune TODOS os problemas em vez de parar no primeiro", () => {
    // Quem monta uma instalacao quer a lista do que falta, nao um erro por
    // tentativa.
    try {
      resolveModules({
        manifests: [mod("a", { dependsOn: ["x"] }), mod("b", { dependsOn: ["y"] })],
        engineVersion: "0.1.0",
      });
      expect.unreachable("deveria ter falhado");
    } catch (error) {
      expect((error as ModuleResolutionError).problems).toHaveLength(2);
    }
  });

  it("detecta ciclo e nomeia o caminho", () => {
    // Ciclo nao e configuracao infeliz: se A precisa de B e B precisa de A, os
    // dois sao um modulo so.
    try {
      resolveModules({
        manifests: [mod("a", { dependsOn: ["b"] }), mod("b", { dependsOn: ["a"] })],
        engineVersion: "0.1.0",
      });
      expect.unreachable("deveria ter falhado");
    } catch (error) {
      expect((error as ModuleResolutionError).problems[0]).toMatch(/a -> b -> a|b -> a -> b/);
    }
  });

  it("recusa modulo que exige um kernel mais novo", () => {
    expect(() =>
      resolveModules({ manifests: [mod("a", { engine: "^2.0.0" })], engineVersion: "0.1.0" }),
    ).toThrow(/exige kernel/);
  });

  it("informa dependencia opcional ausente sem impedir nada", () => {
    const { missingSoft, order } = resolveModules({
      manifests: [mod("sales", { softDependsOn: ["fiscal"] })],
      engineVersion: "0.1.0",
    });
    expect(order).toHaveLength(1);
    expect(missingSoft.get("sales")).toEqual(["fiscal"]);
  });

  it("recusa o mesmo modulo declarado duas vezes", () => {
    expect(() =>
      resolveModules({ manifests: [mod("a"), mod("a")], engineVersion: "0.1.0" }),
    ).toThrow(/mais de uma vez/);
  });
});

describe("compatibilidade de versao do kernel", () => {
  it("aceita qualquer versao com *", () => {
    expect(satisfiesEngine("9.9.9", "*")).toBe(true);
  });

  it("^1.2.0 aceita 1.x a partir de 1.2.0 e recusa 2.x", () => {
    expect(satisfiesEngine("1.2.0", "^1.2.0")).toBe(true);
    expect(satisfiesEngine("1.9.3", "^1.2.0")).toBe(true);
    expect(satisfiesEngine("1.1.9", "^1.2.0")).toBe(false);
    expect(satisfiesEngine("2.0.0", "^1.2.0")).toBe(false);
  });

  it("^0.x fecha no minor, como manda o SemVer para software instavel", () => {
    expect(satisfiesEngine("0.1.5", "^0.1.0")).toBe(true);
    expect(satisfiesEngine("0.2.0", "^0.1.0")).toBe(false);
  });

  it("entende >= e versao exata", () => {
    expect(satisfiesEngine("3.0.0", ">=1.0.0")).toBe(true);
    expect(satisfiesEngine("0.9.0", ">=1.0.0")).toBe(false);
    expect(satisfiesEngine("1.2.3", "1.2.3")).toBe(true);
    expect(satisfiesEngine("1.2.4", "1.2.3")).toBe(false);
  });

  it("respeita o limite SUPERIOR de uma faixa composta", () => {
    // A forma que o campo `engine` da licenca usa (LICENSING.md 4.1). A versao
    // anterior lia `>=1.0.0 <2.0.0` como se fosse apenas `>=1.0.0`: o limite
    // superior era descartado em silencio, e uma licenca restrita a linha 1.x
    // validava contra um kernel 9.x.
    expect(satisfiesEngine("1.0.0", ">=1.0.0 <2.0.0")).toBe(true);
    expect(satisfiesEngine("1.9.9", ">=1.0.0 <2.0.0")).toBe(true);
    expect(satisfiesEngine("2.0.0", ">=1.0.0 <2.0.0")).toBe(false);
    expect(satisfiesEngine("9.9.9", ">=1.0.0 <2.0.0")).toBe(false);
    expect(satisfiesEngine("0.9.9", ">=1.0.0 <2.0.0")).toBe(false);
  });

  it("entende os demais comparadores", () => {
    expect(satisfiesEngine("1.0.0", "<=1.0.0")).toBe(true);
    expect(satisfiesEngine("1.0.1", "<=1.0.0")).toBe(false);
    expect(satisfiesEngine("1.0.1", ">1.0.0")).toBe(true);
    expect(satisfiesEngine("1.0.0", ">1.0.0")).toBe(false);
    expect(satisfiesEngine("1.0.0", "=1.0.0")).toBe(true);
  });

  it("REPROVA faixa que nao entende, em vez de aceitar tudo", () => {
    // A escolha conservadora, e a que evita o defeito da versao anterior: uma
    // faixa em formato inesperado nunca pode valer como "serve para qualquer
    // versao". Numa licenca, isso seria o proprio limite deixando de existir.
    expect(satisfiesEngine("1.0.0", "~1.0.0")).toBe(false);
    expect(satisfiesEngine("1.0.0", ">=1.0")).toBe(false);
    expect(satisfiesEngine("1.0.0", ">=1.0.0 <=")).toBe(false);
    expect(satisfiesEngine("1.0.0", "")).toBe(false);
    expect(satisfiesEngine("1.0.0", "qualquer coisa")).toBe(false);
    // Faixa impossivel tambem reprova, em vez de casar por acidente.
    expect(satisfiesEngine("1.0.0", ">=2.0.0 <1.0.0")).toBe(false);
  });
});

describe("slots", () => {
  const comMenu = mod("sales", {
    permissions: [
      { key: "sales.order.view", label: "Ver pedidos", default: ["viewer"] },
      { key: "sales.price.edit", label: "Editar precos", default: ["manager"] },
    ],
    slots: {
      nav: [
        {
          group: "Vendas",
          key: "orders",
          href: "/sales",
          label: "Pedidos",
          order: 20,
          permission: "sales.order.view",
        },
        {
          group: "Vendas",
          key: "prices",
          href: "/prices",
          label: "Precos",
          order: 10,
          permission: "sales.price.edit",
        },
      ],
    },
  });

  it("ordena pela ordem declarada, com a chave como desempate", () => {
    const snapshot = collectSlots([comMenu]);
    expect(snapshot.nav.map((n) => n.key)).toEqual(["prices", "orders"]);
    expect(snapshot.nav[0]!.moduleId).toBe("sales");
  });

  it("esconde tudo quando o modulo nao esta ativo para a empresa", () => {
    const visivel = visibleSlots(collectSlots([comMenu]), {
      activeModules: new Set(),
      can: () => true,
    });
    expect(visivel.nav).toHaveLength(0);
  });

  it("esconde o que o papel nao pode acessar", () => {
    // Mostrar um caminho que leva a 403 e uma interface que mente sobre o que a
    // pessoa pode fazer.
    const visivel = visibleSlots(collectSlots([comMenu]), {
      activeModules: new Set(["sales"]),
      can: (p) => p === "sales.order.view",
    });
    expect(visivel.nav.map((n) => n.key)).toEqual(["orders"]);
  });
});
