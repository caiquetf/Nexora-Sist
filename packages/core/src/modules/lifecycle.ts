import { and, eq } from "drizzle-orm";
import { recordAudit } from "../audit/service.js";
import type { Executor } from "../persistence/db.js";
import type { ModuleManifest } from "./manifest.js";
import { companyModules } from "./schema.js";

/**
 * Ciclo de vida de um modulo numa empresa.
 *
 *   DISPONIVEL   o codigo esta na instalacao
 *   LICENCIADO   a licenca concede o modulo (Fase 3)
 *   ATIVO        esta empresa o habilitou
 *   INATIVO      desligado; ROTAS FECHADAS, DADOS PRESERVADOS
 *
 * Regra que nao se negocia: desativar NUNCA apaga dado. Um cliente que desliga
 * o modulo de manufatura por um trimestre precisa reencontrar suas ordens de
 * producao intactas ao religar. Remocao de dados e uma acao separada,
 * explicita, confirmada e auditada - e nao um efeito colateral de mexer numa
 * chave.
 */

export type ModuleState = "available" | "active" | "inactive";

export interface ModuleStatus {
  readonly moduleId: string;
  readonly name: string;
  readonly version: string;
  readonly state: ModuleState;
  readonly licensable: boolean;
  readonly dependsOn: readonly string[];
  readonly activatedAt: Date | null;
}

export class ModuleActivationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModuleActivationError";
  }
}

/** Modulos ativos nesta empresa. */
export async function activeModuleIds(
  tx: Executor,
  companyId: string,
): Promise<ReadonlySet<string>> {
  const rows = await tx
    .select({ moduleId: companyModules.moduleId })
    .from(companyModules)
    .where(and(eq(companyModules.companyId, companyId), eq(companyModules.isActive, true)));
  return new Set(rows.map((r) => r.moduleId));
}

/** Estado de cada modulo instalado, na visao desta empresa. */
export async function moduleStatuses(
  tx: Executor,
  companyId: string,
  manifests: readonly ModuleManifest[],
): Promise<ModuleStatus[]> {
  const rows = await tx
    .select()
    .from(companyModules)
    .where(eq(companyModules.companyId, companyId));
  const byId = new Map(rows.map((r) => [r.moduleId, r]));

  return manifests.map((manifest) => {
    const row = byId.get(manifest.id);
    return {
      moduleId: manifest.id,
      name: manifest.name,
      version: manifest.version,
      // Sem linha e "disponivel", nao "inativo": um modulo que chegou numa
      // atualizacao nunca foi desligado por ninguem, e a tela precisa
      // distinguir "novo" de "o cliente desligou".
      state: row === undefined ? "available" : row.isActive ? "active" : "inactive",
      licensable: manifest.licensable,
      dependsOn: manifest.dependsOn,
      activatedAt: row?.activatedAt ?? null,
    };
  });
}

/**
 * Ativa um modulo para a empresa.
 *
 * Recusa se alguma dependencia obrigatoria nao estiver ativa. Ativar um modulo
 * cujas dependencias faltam produziria telas que carregam pela metade e erros
 * sem explicacao - e a mensagem aqui nomeia o que falta, para o administrador
 * resolver em vez de adivinhar.
 */
export async function activateModule(
  tx: Executor,
  params: {
    companyId: string;
    userId: string;
    manifest: ModuleManifest;
    installed: readonly ModuleManifest[];
  },
): Promise<void> {
  const active = await activeModuleIds(tx, params.companyId);
  const installedIds = new Set(params.installed.map((m) => m.id));

  const faltando = params.manifest.dependsOn.filter((id) => !active.has(id));
  if (faltando.length > 0) {
    const detalhe = faltando
      .map((id) => (installedIds.has(id) ? `${id} (instalado, mas inativo)` : `${id} (ausente)`))
      .join(", ");
    throw new ModuleActivationError(
      `"${params.manifest.id}" depende de: ${detalhe}. Ative-os primeiro.`,
    );
  }

  // Estado ANTERIOR, para a trilha registrar so o que de fato mudou.
  const [anterior] = await tx
    .select({ isActive: companyModules.isActive, version: companyModules.activatedVersion })
    .from(companyModules)
    .where(
      and(
        eq(companyModules.companyId, params.companyId),
        eq(companyModules.moduleId, params.manifest.id),
      ),
    )
    .limit(1);

  const now = new Date();
  await tx
    .insert(companyModules)
    .values({
      companyId: params.companyId,
      moduleId: params.manifest.id,
      isActive: true,
      activatedVersion: params.manifest.version,
      activatedAt: now,
      deactivatedAt: null,
      deactivationReason: null,
      createdBy: params.userId,
    })
    .onConflictDoUpdate({
      target: [companyModules.companyId, companyModules.moduleId],
      set: {
        isActive: true,
        activatedVersion: params.manifest.version,
        activatedAt: now,
        deactivatedAt: null,
        deactivationReason: null,
      },
    });

  // Ativar o que ja estava ativo, na mesma versao, nao mudou nada - e a trilha
  // nao registra o que nao aconteceu. Um clique repetido na tela geraria uma
  // sequencia de "ativou" identicos, e quem for auditar depois nao teria como
  // distinguir a ativacao verdadeira do ruido.
  const semMudanca = anterior?.isActive === true && anterior.version === params.manifest.version;
  if (semMudanca) return;

  await recordAudit(tx, {
    companyId: params.companyId,
    userId: params.userId,
    action: "core.module.activate",
    entityType: "module",
    entityId: params.manifest.id,
    before: anterior ? { active: anterior.isActive, version: anterior.version } : null,
    after: { version: params.manifest.version },
  });
}

/**
 * Desativa um modulo para a empresa.
 *
 * Recusa se outro modulo ATIVO depender dele - desligar a base debaixo de quem
 * esta em pe quebraria o dependente sem aviso. A mensagem nomeia os dependentes.
 */
export async function deactivateModule(
  tx: Executor,
  params: {
    companyId: string;
    userId: string;
    moduleId: string;
    installed: readonly ModuleManifest[];
    reason?: string | undefined;
  },
): Promise<void> {
  const active = await activeModuleIds(tx, params.companyId);

  const dependentes = params.installed
    .filter((m) => active.has(m.id) && m.dependsOn.includes(params.moduleId))
    .map((m) => m.id);

  if (dependentes.length > 0) {
    throw new ModuleActivationError(
      `"${params.moduleId}" nao pode ser desativado: ${dependentes.join(", ")} ` +
        `${dependentes.length === 1 ? "depende" : "dependem"} dele e ${dependentes.length === 1 ? "esta ativo" : "estao ativos"}.`,
    );
  }

  // `isActive = true` na condicao, e `returning` para saber se alguma linha
  // realmente mudou de estado. Sem isso, desativar um modulo que nunca foi
  // ativado - ou desativa-lo duas vezes - nao alterava nada no banco e ainda
  // assim gravava "desativou" na trilha. Auditoria que afirma o que nao
  // aconteceu e pior do que auditoria ausente: ela e consultada em disputa, e
  // um registro falso ali contamina os verdadeiros.
  const alteradas = await tx
    .update(companyModules)
    .set({
      isActive: false,
      deactivatedAt: new Date(),
      deactivationReason: params.reason ?? null,
    })
    .where(
      and(
        eq(companyModules.companyId, params.companyId),
        eq(companyModules.moduleId, params.moduleId),
        eq(companyModules.isActive, true),
      ),
    )
    .returning({ moduleId: companyModules.moduleId });

  // Nada mudou: operacao idempotente, sem erro e sem registro.
  if (alteradas.length === 0) return;

  await recordAudit(tx, {
    companyId: params.companyId,
    userId: params.userId,
    action: "core.module.deactivate",
    entityType: "module",
    entityId: params.moduleId,
    // Os DADOS do modulo continuam no banco. A trilha registra o desligamento,
    // nao uma remocao - porque remocao nao aconteceu.
    after: { reason: params.reason ?? null, dataPreserved: true },
  });
}
