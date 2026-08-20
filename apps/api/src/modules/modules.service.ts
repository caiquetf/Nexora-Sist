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
import { and, eq, isNull } from "drizzle-orm";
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

      // Escopo EMPRESA, explicitamente: `settings` e unica por
      // (chave, empresa, filial, usuario), entao filtrar so por empresa+chave
      // tambem casa linhas de filial e de usuario. Com `limit(1)` sem ordem, o
      // Postgres devolveria qualquer uma delas - uma preferencia pessoal
      // gravada sob a mesma chave passaria a valer como a matriz de permissoes
      // da empresa inteira, e qual linha ganha mudaria conforme o plano de
      // execucao. A matriz de papeis e por empresa; filial e usuario nao a
      // sobrescrevem.
      const [row] = await tx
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

      return { activeModules, grants: parseGrants(row?.value) };
    });
  }

  async statusFor(companyId: string): Promise<ModuleStatus[]> {
    return withTenantTransaction(this.db, companyId, (tx) =>
      moduleStatuses(tx, companyId, this.resolved),
    );
  }

  /**
   * Menu, widgets e abas que este usuario deve enxergar.
   *
   * Le modulos ativos E concessoes: decidir o menu com o catalogo padrao,
   * ignorando as concessoes da empresa, produziria um menu que discorda dos
   * guards - item visivel que responde 403 quando a empresa restringiu a
   * permissao, e item ausente para quem a empresa concedeu. O menu nao protege
   * nada (cada rota tem o proprio guard), mas tem de dizer a verdade.
   */
  async navigationFor(
    companyId: string,
    role: string,
    licensedModules: ReadonlySet<string>,
  ): Promise<SlotSnapshot> {
    const { activeModules, grants } = await this.gateDataFor(companyId);
    // Ativo E contratado. Um item de menu de modulo nao contratado levaria a uma
    // rota que responde 403 - o menu nao protege nada, mas nao pode mentir.
    //
    // Modulo nao licenciavel e o proprio sistema: nao tem linha em
    // `company_modules` porque nao se ativa nem se desativa, e nao aparece na
    // lista de modulos de licenca nenhuma. Sem esta excecao, o menu de
    // administracao - usuarios, empresa, permissoes, auditoria - some em toda
    // instalacao real.
    const visiveis = new Set([
      ...this.resolved.filter((m) => !m.licensable).map((m) => m.id),
      ...[...activeModules].filter((id) => licensedModules.has(id)),
    ]);
    return visibleSlots(this.slots, {
      activeModules: visiveis,
      can: (permission) => this.permissionRegistry.can(role, permission, grants),
    });
  }

  /**
   * O que ESTA pessoa pode fazer nesta empresa, em chaves de permissao.
   *
   * A interface usa para decidir o que oferecer - botao de criar, link de
   * editar. Nao protege nada: cada rota tem o proprio guard, e esconder o botao
   * no navegador nao e protecao nenhuma (briefing 14). Vem da MESMA fonte dos
   * guards e do menu, porque uma tela que oferece o que a API recusa e pior do
   * que uma tela que nao oferece nada.
   */
  async permissionsFor(companyId: string, role: string): Promise<string[]> {
    const { grants } = await this.gateDataFor(companyId);
    return this.permissionRegistry
      .list()
      .filter((def) => this.permissionRegistry.can(role, def.key, grants))
      .map((def) => def.key);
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
        `"${moduleId}" faz parte do nucleo e não pode ser desativado.`,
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
    if (!manifest) throw new NotFoundException(`Módulo "${moduleId}" não esta instalado.`);
    return manifest;
  }
}
