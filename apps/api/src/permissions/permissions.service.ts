import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import type { PermissionMatrix, RoleValue, UpdatePermissionsInput } from "@nexora/contracts";
import {
  ROLES,
  recordAudit,
  roleLevel,
  settings,
  withTenantTransaction,
  type Database,
  type Executor,
  type PermissionGrants,
  type Role,
} from "@nexora/core";
import { and, eq, isNull } from "drizzle-orm";
import { DATABASE } from "../persistence/database.module";
import { ModulesService, ROLE_GRANTS_KEY } from "../modules/modules.service";

/**
 * Matriz de permissoes por empresa.
 *
 * Guardada em `settings` sob `core.role_grants`, no escopo da EMPRESA - com
 * `branch_id` e `user_id` nulos. Filial e usuario nao sobrescrevem a matriz de
 * papeis, e fixar isso na leitura e na escrita e o que impede uma preferencia
 * pessoal de virar a politica da empresa.
 *
 * Tres invariantes do catalogo, aplicados na ESCRITA e nao apenas na leitura,
 * para que a matriz gravada seja sempre coerente:
 *
 * 1. Chave fora do catalogo e recusada. O catalogo e fechado, e uma chave
 *    inventada gravada aqui seria lixo que ninguem consulta - ou pior, uma chave
 *    que um modulo futuro passaria a reconhecer com um valor que ninguem decidiu.
 * 2. Permissao fixa (`grantable: false`) nao aceita concessao. Sao as que guardam
 *    a propria matriz e o ciclo de vida da empresa: torna-las concediveis
 *    deixaria um owner revogar de si mesmo a capacidade de corrigir qualquer
 *    concessao, inclusive essa.
 * 3. Papel abaixo do piso e RECUSADO, e nao silenciosamente elevado. A leitura
 *    ja eleva ao piso por seguranca, mas gravar em silencio uma coisa diferente
 *    do que o administrador pediu faria a tela mostrar algo que ele nao escolheu.
 */
@Injectable()
export class PermissionsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly modules: ModulesService,
  ) {}

  async matrix(companyId: string): Promise<PermissionMatrix> {
    const { grants } = await this.modules.gateDataFor(companyId);
    const registro = this.modules.permissions;

    return {
      roles: [...ROLES],
      entries: registro.list().map((def) => ({
        key: def.key,
        label: def.label,
        roles: [...registro.rolesWith(def.key, grants)].sort(porNivel),
        defaultRoles: [...registro.rolesWith(def.key)].sort(porNivel),
        floorRole: def.floorRole,
        grantable: def.grantable,
        customized: def.grantable && Object.prototype.hasOwnProperty.call(grants, def.key),
      })),
    };
  }

  async update(
    companyId: string,
    actorId: string,
    input: UpdatePermissionsInput,
    meta: { ipAddress?: string | undefined },
  ): Promise<PermissionMatrix> {
    const registro = this.modules.permissions;
    const problemas: string[] = [];
    const limpo: Record<string, string[]> = {};

    for (const [chave, papeis] of Object.entries(input.grants)) {
      const def = registro.list().find((d) => d.key === chave);
      if (!def) {
        problemas.push(`"${chave}" nao existe no catalogo desta instalacao`);
        continue;
      }
      if (!def.grantable) {
        problemas.push(`"${chave}" e fixa e nao aceita concessao`);
        continue;
      }
      const piso = roleLevel(def.floorRole);
      const abaixo = papeis.filter((p) => roleLevel(p as Role) < piso);
      if (abaixo.length > 0) {
        problemas.push(
          `"${chave}" nao pode ser concedida a ${abaixo.join(", ")}: o minimo e ${def.floorRole}`,
        );
        continue;
      }
      // Sem duplicata e em ordem estavel: a matriz e comparada entre versoes no
      // suporte, e ordem instavel produziria diferenca onde nao ha mudanca.
      limpo[chave] = [...new Set(papeis)].sort(porNivel);
    }

    if (problemas.length > 0) {
      throw new BadRequestException(`Matriz de permissoes invalida: ${problemas.join("; ")}`);
    }

    await withTenantTransaction(
      this.db,
      companyId,
      async (tx) => {
        const antes = await this.readGrants(tx, companyId);
        const valor = JSON.stringify(limpo);

        const [existente] = await tx
          .select({ id: settings.id })
          .from(settings)
          .where(
            and(
              eq(settings.companyId, companyId),
              isNull(settings.branchId),
              isNull(settings.userId),
              eq(settings.key, ROLE_GRANTS_KEY),
            ),
          )
          .limit(1);

        if (existente) {
          await tx.update(settings).set({ value: valor }).where(eq(settings.id, existente.id));
        } else {
          await tx.insert(settings).values({
            companyId,
            branchId: null,
            userId: null,
            key: ROLE_GRANTS_KEY,
            value: valor,
          });
        }

        await recordAudit(tx, {
          companyId,
          userId: actorId,
          action: "core.permission.update",
          entityType: "settings",
          entityId: ROLE_GRANTS_KEY,
          before: antes,
          after: limpo,
          ipAddress: meta.ipAddress,
        });
      },
      actorId,
    );

    return this.matrix(companyId);
  }

  private async readGrants(tx: Executor, companyId: string): Promise<PermissionGrants> {
    const [linha] = await tx
      .select({ value: settings.value })
      .from(settings)
      .where(
        and(
          eq(settings.companyId, companyId),
          isNull(settings.branchId),
          isNull(settings.userId),
          eq(settings.key, ROLE_GRANTS_KEY),
        ),
      )
      .limit(1);

    if (!linha) return {};
    try {
      const parsed: unknown = JSON.parse(linha.value);
      return typeof parsed === "object" && parsed !== null ? (parsed as PermissionGrants) : {};
    } catch {
      return {};
    }
  }
}

/** Do papel mais baixo para o mais alto: e como a tela mostra as colunas. */
function porNivel(a: string, b: string): number {
  return roleLevel(a as Role) - roleLevel(b as Role);
}

export type { RoleValue };
