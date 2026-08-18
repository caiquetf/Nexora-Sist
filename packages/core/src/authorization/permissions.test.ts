import { describe, expect, it } from "vitest";
import { KERNEL_PERMISSIONS, PermissionRegistry, kernelPermissions } from "./permissions.js";

describe("registro de permissoes", () => {
  it("recusa chave duplicada em vez de deixar a ultima vencer", () => {
    expect(
      () =>
        new PermissionRegistry([
          { key: "a.b.c", label: "x", defaultRole: "viewer", floorRole: "viewer", grantable: true },
          { key: "a.b.c", label: "y", defaultRole: "owner", floorRole: "owner", grantable: true },
        ]),
    ).toThrow(/duplicada/i);
  });

  it("falha fechada para chave fora do registro", () => {
    expect(kernelPermissions.can("owner", "inexistente.total.poder")).toBe(false);
    expect(kernelPermissions.rolesWith("inexistente.total.poder").size).toBe(0);
  });

  it("falha fechada para papel desconhecido", () => {
    expect(kernelPermissions.can("superadmin", "core.company.view")).toBe(false);
  });
});

describe("papeis sao independentes, sem hierarquia implicita", () => {
  it("concessao a um papel nao vaza para os outros", () => {
    // Apenas manager recebe. admin e owner, mais altos, NAO herdam.
    const grants = { "core.user.view": ["manager"] };
    expect(kernelPermissions.can("manager", "core.user.view", grants)).toBe(true);
    expect(kernelPermissions.can("admin", "core.user.view", grants)).toBe(false);
    expect(kernelPermissions.can("owner", "core.user.view", grants)).toBe(false);
  });

  it("sem concessao, o padrao vale do defaultRole para cima", () => {
    // core.user.view tem default manager.
    expect(kernelPermissions.can("operator", "core.user.view")).toBe(false);
    expect(kernelPermissions.can("manager", "core.user.view")).toBe(true);
    expect(kernelPermissions.can("admin", "core.user.view")).toBe(true);
    expect(kernelPermissions.can("owner", "core.user.view")).toBe(true);
  });
});

describe("piso por permissao", () => {
  it("ignora papel abaixo do piso, mesmo gravado a mao no banco", () => {
    // core.company.manage tem piso admin; a concessao tenta descer a operator.
    const grants = { "core.company.manage": ["operator", "manager", "admin"] };
    const roles = kernelPermissions.rolesWith("core.company.manage", grants);
    expect(roles.has("operator")).toBe(false);
    expect(roles.has("manager")).toBe(false);
    expect(roles.has("admin")).toBe(true);
  });

  it("aplica o piso na LEITURA, entao concessao antiga tambem e corrigida", () => {
    // Nada foi "salvo" agora: e exatamente o cenario de uma linha herdada de
    // uma versao anterior do produto, com regra mais frouxa.
    const legado = { "core.company.manage": ["viewer"] };
    expect(kernelPermissions.can("viewer", "core.company.manage", legado)).toBe(false);
  });
});

describe("permissoes fixas", () => {
  it("nao consultam concessoes, entao nao ha linha forjada que as amplie", () => {
    const forjada = {
      "core.permission.manage": ["viewer", "operator", "manager", "admin", "owner"],
    };
    expect(kernelPermissions.can("viewer", "core.permission.manage", forjada)).toBe(false);
    expect(kernelPermissions.can("admin", "core.permission.manage", forjada)).toBe(false);
    expect(kernelPermissions.can("owner", "core.permission.manage", forjada)).toBe(true);
  });

  it("guardam a propria matriz: so owner edita permissoes", () => {
    const def = KERNEL_PERMISSIONS.find((p) => p.key === "core.permission.manage");
    expect(def?.grantable).toBe(false);
    expect(def?.defaultRole).toBe("owner");
  });
});

describe("extensao por modulo", () => {
  it("acrescenta permissoes sem mutar o registro do kernel", () => {
    const comVendas = kernelPermissions.extend([
      {
        key: "sales.order.create",
        label: "Criar pedidos",
        defaultRole: "operator",
        floorRole: "viewer",
        grantable: true,
      },
    ]);
    expect(comVendas.can("operator", "sales.order.create")).toBe(true);
    // O registro original segue sem conhecer o modulo.
    expect(kernelPermissions.has("sales.order.create")).toBe(false);
  });

  it("recusa modulo que redeclare uma chave existente", () => {
    expect(() =>
      kernelPermissions.extend([
        {
          key: "core.permission.manage",
          label: "Sequestro",
          defaultRole: "viewer",
          floorRole: "viewer",
          grantable: true,
        },
      ]),
    ).toThrow(/duplicada/i);
  });
});
