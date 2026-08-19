import type { DashboardWidgetSlot, ModuleManifest, NavSlot, SettingsTabSlot } from "./manifest.js";

/**
 * Slots: os pontos de extensao que o nucleo declara e os modulos preenchem.
 *
 * O nucleo nunca importa um modulo. Ele pergunta "quem contribuiu para o menu?"
 * e recebe uma lista de dados - nao de codigo. E o que mantem a fronteira de pe
 * quando o sistema cresce: acrescentar um modulo nao muda uma linha do nucleo.
 */

/** Uma contribuicao carrega o modulo de origem, para filtro e diagnostico. */
export type Contribution<T> = T & { readonly moduleId: string };

export interface SlotSnapshot {
  readonly nav: readonly Contribution<NavSlot>[];
  readonly dashboardWidget: readonly Contribution<DashboardWidgetSlot>[];
  readonly settingsTab: readonly Contribution<SettingsTabSlot>[];
}

export interface SlotFilter {
  /** Modulos ativos para a empresa da requisicao. */
  readonly activeModules: ReadonlySet<string>;
  /** Decide se o papel do usuario tem a permissao exigida pela contribuicao. */
  readonly can: (permission: string) => boolean;
}

/**
 * Coleta as contribuicoes dos manifestos.
 *
 * Recebe os manifestos ja resolvidos e ordenados, entao a ordem de insercao e
 * estavel entre instalacoes - o menu nao muda de sequencia de um cliente para
 * outro sem motivo.
 */
export function collectSlots(manifests: readonly ModuleManifest[]): SlotSnapshot {
  const nav: Contribution<NavSlot>[] = [];
  const dashboardWidget: Contribution<DashboardWidgetSlot>[] = [];
  const settingsTab: Contribution<SettingsTabSlot>[] = [];

  for (const manifest of manifests) {
    for (const item of manifest.slots.nav) nav.push({ ...item, moduleId: manifest.id });
    for (const item of manifest.slots.dashboardWidget)
      dashboardWidget.push({ ...item, moduleId: manifest.id });
    for (const item of manifest.slots.settingsTab)
      settingsTab.push({ ...item, moduleId: manifest.id });
  }

  // Ordem declarada pelo modulo primeiro, chave como desempate: dois modulos
  // que pedem a mesma posicao ficam sempre na mesma sequencia.
  nav.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
  dashboardWidget.sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
  settingsTab.sort((a, b) => a.key.localeCompare(b.key));

  return { nav, dashboardWidget, settingsTab };
}

/**
 * O que ESTE usuario, nesta empresa, deve enxergar.
 *
 * Dois filtros, e os dois importam: o modulo precisa estar ativo para a empresa
 * E o usuario precisa ter a permissao. Esconder o item de menu nunca e a
 * protecao - a rota tem o proprio guard (ARCHITECTURE.md 6.3) - mas mostrar um
 * caminho que leva a 403 e uma interface que mente sobre o que a pessoa pode
 * fazer.
 */
export function visibleSlots(snapshot: SlotSnapshot, filter: SlotFilter): SlotSnapshot {
  const allowed = <T extends { moduleId: string; permission: string }>(item: T): boolean =>
    filter.activeModules.has(item.moduleId) && filter.can(item.permission);

  return {
    nav: snapshot.nav.filter(allowed),
    dashboardWidget: snapshot.dashboardWidget.filter(allowed),
    settingsTab: snapshot.settingsTab.filter(allowed),
  };
}
