import { boolean, index, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { auditColumns, idRef, instant, primaryId } from "../persistence/columns.js";
import { companies } from "../tenancy/schema.js";

/**
 * Ativacao de um modulo POR EMPRESA.
 *
 * Duas coisas diferentes que costumam ser confundidas:
 *
 *   LICENCIADO  a instalacao contratou o modulo. Vale para a instalacao
 *               inteira e vem da licenca assinada (Fase 3).
 *   ATIVO       esta empresa quer usa-lo. Vale por empresa e vive nesta tabela.
 *
 * Um cliente com tres empresas pode contratar o modulo de manufatura e ativa-lo
 * so na fabrica, deixando as outras duas sem o menu e sem as rotas. Guardar a
 * ativacao por empresa e o que torna isso possivel sem uma instalacao por
 * empresa.
 *
 * Ausencia de linha significa INATIVO: um modulo novo, chegado numa
 * atualizacao, nao se liga sozinho no meio da operacao de ninguem.
 */
export const companyModules = pgTable(
  "company_modules",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    /** Identificador do manifesto, ex.: "sales". */
    moduleId: varchar("module_id", { length: 64 }).notNull(),
    isActive: boolean("is_active").notNull().default(false),
    /** Versao do modulo na ultima ativacao, para diagnostico de suporte. */
    activatedVersion: varchar("activated_version", { length: 32 }),
    activatedAt: instant("activated_at"),
    deactivatedAt: instant("deactivated_at"),
    /** Motivo da ultima desativacao, quando informado. */
    deactivationReason: text("deactivation_reason"),
    ...auditColumns,
  },
  (t) => [
    uniqueIndex("uq_company_module").on(t.companyId, t.moduleId),
    index("ix_company_modules_company").on(t.companyId),
  ],
);
