import { z } from "zod";
import { ROLES, type Role } from "../identity/schema.js";

/**
 * Manifesto de um modulo de negocio.
 *
 * E a unica coisa que o kernel sabe sobre um modulo. Tudo o que o modulo quer
 * do sistema - rotas, permissoes, itens de menu, dependencias - passa por aqui,
 * de forma declarativa. O kernel nunca importa o modulo (MODULE_SYSTEM.md 6);
 * ele le o manifesto.
 *
 * Validado no boot: manifesto invalido impede a partida, e nao vira aviso em
 * log. Um modulo que declara uma permissao fora do formato, ou uma dependencia
 * que nao existe, e um defeito de empacotamento - e defeito de empacotamento
 * aparece na instalacao, nao na primeira vez que um usuario clica no menu.
 */

/** `<modulo>.<recurso>.<acao>`, tudo em minusculas. */
const PERMISSION_KEY = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

/** Identificador de modulo: minusculas, digitos e hifen. */
const MODULE_ID = /^[a-z][a-z0-9-]*$/;

const roleSchema = z.enum(ROLES);

const permissionSchema = z.object({
  key: z.string().regex(PERMISSION_KEY, "formato esperado: <modulo>.<recurso>.<acao>"),
  label: z.string().min(1),
  /** Papel a partir do qual a permissao vale por padrao. */
  default: z.array(roleSchema).min(1),
  /** Menor papel que um owner pode conceder. Ausente: viewer. */
  floor: roleSchema.optional(),
  /** `false`: fixa, nenhuma concessao a altera. */
  grantable: z.boolean().default(true),
});

const navSlotSchema = z.object({
  group: z.string().min(1),
  key: z.string().min(1),
  href: z.string().startsWith("/"),
  label: z.string().min(1),
  order: z.number(),
  /** Toda entrada de menu carrega a permissao que a revela. */
  permission: z.string().regex(PERMISSION_KEY),
  icon: z.string().optional(),
});

const widgetSlotSchema = z.object({
  key: z.string().min(1),
  component: z.string().min(1),
  permission: z.string().regex(PERMISSION_KEY),
  order: z.number().default(0),
});

const settingsTabSchema = z.object({
  key: z.string().min(1),
  href: z.string().startsWith("/"),
  label: z.string().min(1),
  permission: z.string().regex(PERMISSION_KEY),
});

export const manifestSchema = z.object({
  id: z.string().regex(MODULE_ID, "use minusculas, digitos e hifen"),
  name: z.string().min(1),
  /** SemVer do modulo. */
  version: z.string().regex(/^\d+\.\d+\.\d+/, "use SemVer"),

  /**
   * Faixa de versoes do kernel com que este modulo funciona.
   *
   * Impede um modulo novo de subir num kernel antigo, que e o cenario em que a
   * falha aparece longe da causa: o modulo chama uma API que ainda nao existe e
   * o erro so se revela na primeira requisicao que passa por ali.
   */
  engine: z.string().min(1),

  /** Sem estes, o modulo nao ativa. */
  dependsOn: z.array(z.string().regex(MODULE_ID)).default([]),
  /** Se presentes, integra; se nao, funciona sem. */
  softDependsOn: z.array(z.string().regex(MODULE_ID)).default([]),

  /** `false`: parte do nucleo, nao se vende separado. */
  licensable: z.boolean().default(true),

  permissions: z.array(permissionSchema).default([]),

  slots: z
    .object({
      nav: z.array(navSlotSchema).default([]),
      dashboardWidget: z.array(widgetSlotSchema).default([]),
      settingsTab: z.array(settingsTabSchema).default([]),
    })
    .default({ nav: [], dashboardWidget: [], settingsTab: [] }),

  /** Contrato publico do modulo: o que ele publica e o que escuta. */
  publishes: z.array(z.string()).default([]),
  subscribes: z.array(z.string()).default([]),
});

export type ModuleManifest = z.infer<typeof manifestSchema>;
export type ModulePermission = z.infer<typeof permissionSchema>;
export type NavSlot = z.infer<typeof navSlotSchema>;
export type DashboardWidgetSlot = z.infer<typeof widgetSlotSchema>;
export type SettingsTabSlot = z.infer<typeof settingsTabSchema>;

/**
 * Declara um modulo.
 *
 * Valida na hora da chamada, e nao no boot: o erro aponta para o arquivo do
 * manifesto, com o campo que esta errado, em vez de aparecer como uma falha
 * generica de inicializacao.
 */
export function defineModule(input: unknown): ModuleManifest {
  const parsed = manifestSchema.safeParse(input);
  if (parsed.success) return validateCoherence(parsed.data);

  const issues = parsed.error.issues
    .map((i) => `  - ${i.path.join(".") || "(raiz)"}: ${i.message}`)
    .join("\n");
  throw new Error(`Manifesto de modulo invalido:\n${issues}`);
}

/**
 * Coerencia interna do manifesto - o que o schema sozinho nao alcanca.
 *
 * Cada uma destas regras corresponde a um erro que so apareceria em execucao,
 * geralmente como uma tela em branco ou um 403 sem explicacao.
 */
function validateCoherence(manifest: ModuleManifest): ModuleManifest {
  const problems: string[] = [];
  const declared = new Set(manifest.permissions.map((p) => p.key));

  // Permissao de um modulo pertence ao namespace dele. Sem isso, um modulo
  // poderia declarar "core.permission.manage" e ampliar a propria autoridade.
  for (const permission of manifest.permissions) {
    if (!permission.key.startsWith(`${manifest.id.replace(/-/g, "_")}.`)) {
      problems.push(
        `a permissao "${permission.key}" nao pertence ao namespace do modulo ` +
          `("${manifest.id.replace(/-/g, "_")}.")`,
      );
    }
  }

  // Um item de menu que aponta para permissao inexistente some para todo mundo,
  // sem erro nenhum - o tipo de defeito que so aparece quando um cliente
  // pergunta por que a tela nao esta la.
  const slotRefs = [
    ...manifest.slots.nav.map((s) => [s.permission, `nav "${s.key}"`] as const),
    ...manifest.slots.dashboardWidget.map((s) => [s.permission, `widget "${s.key}"`] as const),
    ...manifest.slots.settingsTab.map((s) => [s.permission, `settingsTab "${s.key}"`] as const),
  ];
  for (const [key, origem] of slotRefs) {
    if (!declared.has(key) && !key.startsWith("core.")) {
      problems.push(`${origem} exige a permissao "${key}", que o modulo nao declara`);
    }
  }

  if (manifest.dependsOn.includes(manifest.id)) {
    problems.push("o modulo declara dependencia de si mesmo");
  }

  const duplicadas = manifest.permissions
    .map((p) => p.key)
    .filter((key, index, all) => all.indexOf(key) !== index);
  if (duplicadas.length > 0) {
    problems.push(`permissoes duplicadas: ${[...new Set(duplicadas)].join(", ")}`);
  }

  if (problems.length > 0) {
    throw new Error(
      `Manifesto de "${manifest.id}" incoerente:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
    );
  }
  return manifest;
}

/** Papeis padrao de uma permissao de modulo, no formato do registro do kernel. */
export function toPermissionDefinition(permission: ModulePermission): {
  key: string;
  label: string;
  defaultRole: Role;
  floorRole: Role;
  grantable: boolean;
} {
  // O registro do kernel guarda o papel MINIMO; o manifesto lista os papeis
  // concedidos, que e como um autor de modulo pensa. A conversao pega o mais
  // baixo da lista.
  const level: Record<Role, number> = {
    viewer: 1,
    operator: 2,
    manager: 3,
    admin: 4,
    owner: 5,
  };
  const lowest = [...permission.default].sort((a, b) => level[a] - level[b])[0]!;
  return {
    key: permission.key,
    label: permission.label,
    defaultRole: lowest,
    floorRole: permission.floor ?? "viewer",
    grantable: permission.grantable,
  };
}
