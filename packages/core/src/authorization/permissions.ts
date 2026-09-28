import { ROLES, type Role } from "../identity/schema.js";

/**
 * Registro de permissoes do NEXORA.
 *
 * Fechado: uma chave que nao esta aqui nao existe. Modulo declara as suas no
 * manifesto e elas sao validadas contra este formato antes de entrar
 * (MODULE_SYSTEM.md 8).
 *
 * Tres propriedades que este modelo garante, e que sao a razao de ele existir:
 *
 * 1. Papeis sao INDEPENDENTES. Estar em `admin` nao implica ter as permissoes
 *    de `manager`. Hierarquia implicita e a origem classica do bug em que uma
 *    permissao concedida a um papel intermediario vaza para cima sem ninguem
 *    pedir.
 * 2. Cada permissao tem um PISO, aplicado na LEITURA e nao so ao salvar. Uma
 *    concessao gravada a mao, ou herdada de uma versao anterior, nunca desce
 *    abaixo do piso.
 * 3. Falha FECHADA. Papel desconhecido nao pertence a conjunto nenhum.
 */

const ROLE_LEVEL: Readonly<Record<Role, number>> = Object.freeze({
  viewer: 1,
  operator: 2,
  manager: 3,
  admin: 4,
  owner: 5,
});

export interface PermissionDefinition {
  /** `<dominio>.<recurso>.<acao>` */
  readonly key: string;
  readonly label: string;
  /** Papel a partir do qual a permissao vale por padrao. */
  readonly defaultRole: Role;
  /** Menor papel que um owner pode definir como minimo desta permissao. */
  readonly floorRole: Role;
  /** `false`: fixa no padrao, nenhuma concessao a altera. */
  readonly grantable: boolean;
}

function perm(
  key: string,
  label: string,
  defaultRole: Role,
  floorRole: Role = "viewer",
  grantable = true,
): PermissionDefinition {
  return { key, label, defaultRole, floorRole, grantable };
}

/**
 * Permissoes do KERNEL. Modulo de negocio acrescenta as suas em tempo de
 * registro; nenhuma regra de vendas, estoque ou financeiro aparece aqui.
 */
export const KERNEL_PERMISSIONS: readonly PermissionDefinition[] = Object.freeze([
  perm("core.company.view", "Ver dados da empresa", "viewer"),
  perm("core.company.manage", "Gerenciar empresa e filiais", "admin", "admin"),
  perm("core.user.view", "Ver usuários", "manager"),
  perm("core.user.manage", "Criar e editar usuários", "admin"),
  perm("core.settings.view", "Ver configurações", "manager"),
  perm("core.settings.manage", "Alterar configurações", "admin"),
  perm("core.audit.view", "Consultar auditoria", "manager"),
  // Par de `core.permission.manage`, que ja existia sozinha. Ver a matriz e
  // diagnostico - "por que fulano nao consegue faturar?" se responde lendo,
  // e obrigar quem responde a ser owner transformaria toda duvida de acesso
  // num chamado para o dono da empresa.
  perm("core.permission.view", "Ver a matriz de permissões", "manager"),
  // Exportar TODOS os dados da empresa, em formato aberto. Piso em `admin`
  // porque e a base inteira num arquivo - inclusive o que cada papel nao
  // alcanca pela tela. Nao e fixa: um cliente que queira dar esse direito ao
  // contador dele decide isso, e a decisao e dele.
  perm("core.data.export", "Exportar todos os dados da empresa", "admin", "admin"),

  // Fixas. `core.permission.manage` guarda a propria matriz: se fosse
  // concedivel, um owner poderia revogar a si mesmo a capacidade de corrigir
  // qualquer concessao - inclusive essa.
  perm("core.permission.manage", "Editar permissões dos papéis", "owner", "owner", false),
  perm("core.company.lifecycle", "Desativar e reconfigurar a empresa", "owner", "owner", false),
  perm("core.license.manage", "Gerenciar a licença", "owner", "owner", false),
]);

/** Concessoes por empresa: `{ [chave]: Role[] }`. Guarda apenas o que difere do padrao. */
export type PermissionGrants = Readonly<Record<string, readonly string[]>>;

export class PermissionRegistry {
  private readonly byKey: ReadonlyMap<string, PermissionDefinition>;

  constructor(definitions: readonly PermissionDefinition[] = KERNEL_PERMISSIONS) {
    const map = new Map<string, PermissionDefinition>();
    for (const def of definitions) {
      if (map.has(def.key)) throw new Error(`Permissão duplicada: ${def.key}`);
      map.set(def.key, def);
    }
    this.byKey = map;
  }

  /** Registro ampliado com as permissoes de um modulo, sem mutar este. */
  extend(definitions: readonly PermissionDefinition[]): PermissionRegistry {
    return new PermissionRegistry([...this.byKey.values(), ...definitions]);
  }

  has(key: string): boolean {
    return this.byKey.has(key);
  }

  list(): readonly PermissionDefinition[] {
    return [...this.byKey.values()];
  }

  /**
   * Papeis que tem a permissao nesta empresa.
   *
   * Permissao fixa jamais consulta concessoes: nenhuma linha forjada em
   * `role_grants` amplia uma permissao de owner.
   */
  rolesWith(key: string, grants: PermissionGrants = {}): ReadonlySet<Role> {
    const def = this.byKey.get(key);
    if (!def) return new Set(); // fora do registro: falha fechada

    const floor = ROLE_LEVEL[def.floorRole];

    if (def.grantable && Object.prototype.hasOwnProperty.call(grants, key)) {
      const stored = grants[key] ?? [];
      // Papel desconhecido e ignorado; papel abaixo do piso e DESCARTADO, na
      // leitura - e nao "elevado ao piso", como este comentario dizia: elevar
      // daria a permissao a um papel que ninguem escolheu. Descartando, a
      // concessao antiga ou gravada a mao so pode perder, nunca ganhar.
      return new Set(stored.filter((r): r is Role => isRole(r) && ROLE_LEVEL[r] >= floor));
    }

    const fromLevel = ROLE_LEVEL[def.defaultRole];
    return new Set(ROLES.filter((r) => ROLE_LEVEL[r] >= fromLevel));
  }

  /** O papel tem a permissao nesta empresa? */
  can(role: string, key: string, grants: PermissionGrants = {}): boolean {
    return isRole(role) && this.rolesWith(key, grants).has(role);
  }
}

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function roleLevel(role: Role): number {
  return ROLE_LEVEL[role];
}

export const kernelPermissions = new PermissionRegistry();
