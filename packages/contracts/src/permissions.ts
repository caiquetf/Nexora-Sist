import { z } from "zod";
import { roleSchema, type RoleValue } from "./users.js";

/**
 * Matriz de permissoes da empresa.
 *
 * O catalogo e FECHADO: a instalacao conhece um conjunto fixo de chaves, vindo do
 * kernel mais o que cada modulo declara no manifesto. O cliente nao inventa
 * permissao - ele decide QUAIS PAPEIS tem cada uma das que existem.
 */

/** `{ "core.user.view": ["manager", "admin", "owner"] }` */
export const permissionGrantsSchema = z.record(z.string(), z.array(roleSchema));
export type PermissionGrantsInput = z.infer<typeof permissionGrantsSchema>;

export const updatePermissionsSchema = z.object({
  /**
   * Substitui a matriz INTEIRA, e nao apenas as chaves enviadas.
   *
   * Deliberado: uma tela de matriz mostra tudo e salva tudo, e um `PATCH`
   * parcial criaria a duvida de se a chave ausente foi removida ou apenas nao
   * foi tocada. Chave ausente aqui significa "volta ao padrao do catalogo".
   */
  grants: permissionGrantsSchema,
});
export type UpdatePermissionsInput = z.infer<typeof updatePermissionsSchema>;

export interface PermissionEntry {
  readonly key: string;
  readonly label: string;
  /** Papeis que TEM a permissao nesta empresa, ja com o piso aplicado. */
  readonly roles: readonly RoleValue[];
  /** Papeis que teriam a permissao sem nenhuma concessao. */
  readonly defaultRoles: readonly RoleValue[];
  /** Menor papel que pode receber esta permissao. */
  readonly floorRole: RoleValue;
  /** `false`: fixa no padrao. Nenhuma concessao a altera, e a tela nao a edita. */
  readonly grantable: boolean;
  /** A empresa alterou esta chave em relacao ao padrao? */
  readonly customized: boolean;
}

export interface PermissionMatrix {
  readonly entries: readonly PermissionEntry[];
  readonly roles: readonly RoleValue[];
}
