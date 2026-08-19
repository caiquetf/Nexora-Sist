import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  ModuleActivationError,
  activateModule,
  activeModuleIds,
  collectSlots,
  deactivateModule,
  kernelPermissions,
  toPermissionDefinition,
  moduleStatuses,
  resolveModules,
  visibleSlots,
  withTenantTransaction,
  type Database,
  type ModuleManifest,
  settings,
  type ModuleStatus,
  type PermissionGrants,
  type PermissionRegistry,
  type SlotSnapshot,
} from "@nexora/core";
import { and, eq } from "drizzle-orm";
import { DATABASE } from "../persistence/database.module";
import { ENGINE_VERSION_TOKEN, INSTALLED_MODULES_TOKEN } from "./installed";

/** Chave sob a qual as concessoes por empresa sao guardadas em `settings`. */
export const ROLE_GRANTS_KEY = "core.role_grants";

/**
 * Concessao ilegivel cai no padrao do registro, que e o comportamento seguro:
 * o padrao nunca concede mais do que o catalogo previu.
 */
function parseGrants(value: string | undefined): PermissionGrants {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null ? (parsed as PermissionGrants) : {};
  } catch {
    return {};
  }
}

@Injectable()
export class ModulesService {
  /** Ordem topologica, resolvida uma vez na partida. */
  private readonly resolved: readonly ModuleManifest[];
  private readonly slots: SlotSnapshot;
  /**
   * Catalogo de permissoes do kernel MAIS as declaradas pelos modulos.
   *
   * Sem esta juncao, uma permissao de modulo nao existe para o registro, e o
   * registro falha fechado: o gate negaria toda rota do modulo e o menu dele
   * ficaria invisivel para todo mundo, inclusive para o owner. O registro
   * continua FECHADO - o modulo nao inventa permissao em tempo de execucao, ele
   * a declara no manifesto, que e validado na partida.
   */
  private readonly permissionRegistry: PermissionRegistry;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    // Injetados, e nao importados direto: e o que permite ao teste montar um
    // conjunto de modulos e exercitar dependencia, ciclo e ativacao sem
    // precisar de modulos de negocio de verdade - que so existem a partir da
    // Fase 5.
    @Inject(INSTALLED_MODULES_TOKEN) manifests: readonly ModuleManifest[],
    @Inject(ENGINE_VERSION_TOKEN) engineVersion: string,
  ) {
    // Resolver aqui, e nao sob demanda, e o que faz um conjunto de modulos
    // incoerente derrubar a partida em vez de falhar na primeira requisicao que
    // por acaso tocar o modulo com problema.
    const resolution = resolveModules({ manifests, engineVersion });
    this.resolved = resolution.order;
    this.slots = collectSlots(this.resolved);
    this.permissionRegistry = kernelPermissions.extend(
      this.resolved.flatMap((m) => m.permissions.map(toPermissionDefinition)),
    );
  }

  /** Manifestos instalados, em ordem de dependencia. */
  get installed(): readonly ModuleManifest[] {
    return this.resolved;
  }

  /** Catalogo completo: kernel + modulos. E contra este que os guards decidem. */
  get permissions(): PermissionRegistry {
    return this.permissionRegistry;
  }

  manifestOf(moduleId: string): ModuleManifest | undefined {
    return this.resolved.find((m) => m.id === moduleId);
  }

  /**
   * Modulos ativos para a empresa.
   *
   * Lido a cada requisicao que precisa dele, dentro do escopo. Sem cache por
   * enquanto: uma leitura indexada por empresa e barata, e cache aqui traria de
   * volta o problema que evitamos ao NAO por os modulos no token - uma
   * desativacao que so vale quando o cache vencer.
   */
  async activeFor(companyId: string): Promise<ReadonlySet<string>> {
    return withTenantTransaction(this.db, companyId, (tx) => activeModuleIds(tx, companyId));
  }

  /**
   * Modulos ativos E concessoes de permissao, numa transacao so.
   *
   * As duas leituras precisam do mesmo escopo publicado, e abrir duas
   * transacoes por requisicao dobrava o custo fixo sem nenhum ganho: eram
   * BEGIN, dois SET LOCAL e COMMIT duas vezes antes do handler comecar.
   */
  async gateDataFor(companyId: string): Promise<{
    activeModules: ReadonlySet<string>;
    grants: PermissionGrants;
  }> {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const activeModules = await activeModuleIds(tx, companyId);

      const [row] = await tx
        .select({ value: settings.value })
        .from(settings)
        .where(and(eq(settings.companyId, companyId), eq(settings.key, ROLE_GRANTS_KEY)))
        .limit(1);

      return { activeModules, grants: parseGrants(row?.value) };
    });
  }

  async statusFor(companyId: string): Promise<ModuleStatus[]> {
    return withTenantTransaction(this.db, companyId, (tx) =>
      moduleStatuses(tx, companyId, this.resolved),
    );
  }

  /** Menu, widgets e abas que este usuario deve enxergar. */
  async visibleFor(companyId: string, can: (permission: string) => boolean): Promise<SlotSnapshot> {
    const active = await this.activeFor(companyId);
    return visibleSlots(this.slots, { activeModules: active, can });
  }

  async activate(companyId: string, userId: string, moduleId: string): Promise<void> {
    const manifest = this.require(moduleId);
    await withTenantTransaction(
      this.db,
      companyId,
      (tx) => activateModule(tx, { companyId, userId, manifest, installed: this.resolved }),
      userId,
    );
  }

  async deactivate(
    companyId: string,
    userId: string,
    moduleId: string,
    reason?: string,
  ): Promise<void> {
    const manifest = this.require(moduleId);
    if (!manifest.licensable) {
      // O nucleo nao se desliga: sem ele nao ha sistema para religa-lo.
      throw new ModuleActivationError(
        `"${moduleId}" faz parte do nucleo e nao pode ser desativado.`,
      );
    }
    await withTenantTransaction(
      this.db,
      companyId,
      (tx) =>
        deactivateModule(tx, {
          companyId,
          userId,
          moduleId,
          installed: this.resolved,
          reason,
        }),
      userId,
    );
  }

  private require(moduleId: string): ModuleManifest {
    const manifest = this.manifestOf(moduleId);
    if (!manifest) throw new NotFoundException(`Modulo "${moduleId}" nao esta instalado.`);
    return manifest;
  }
}
