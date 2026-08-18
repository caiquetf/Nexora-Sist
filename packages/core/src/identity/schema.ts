import { boolean, index, integer, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { auditColumns, idRef, instant, primaryId, softDelete } from "../persistence/columns.js";
import { branches, companies } from "../tenancy/schema.js";

/**
 * Usuario da instalacao.
 *
 * O usuario e da instalacao, nao da empresa: uma pessoa que trabalha em duas
 * empresas do mesmo cliente entra uma vez e troca de empresa. O vinculo com
 * empresa e o papel dentro dela ficam em `userCompanyAccess`.
 */
export const users = pgTable(
  "users",
  {
    id: primaryId(),
    email: varchar("email", { length: 320 }).notNull(),
    name: text("name").notNull(),
    /** Hash Argon2id. Nunca a senha, nunca reversivel (SECURITY.md 2). */
    passwordHash: text("password_hash").notNull(),
    /**
     * Nonce de sessao. Todo token emitido carrega o valor vigente; trocar este
     * campo invalida instantaneamente TODOS os tokens do usuario, sem manter
     * lista negra. Logout, troca de senha e desativacao mexem aqui.
     */
    sessionNonce: idRef("session_nonce").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    /** Bloqueio temporario por forca bruta (SECURITY.md 2). */
    failedLoginAttempts: integer("failed_login_attempts").notNull().default(0),
    lockedUntil: instant("locked_until"),
    lastLoginAt: instant("last_login_at"),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [uniqueIndex("uq_users_email").on(t.email)],
);

/**
 * Papeis do NEXORA.
 *
 * A lista e fechada de proposito. Papel customizado do cliente e uma camada
 * acima disto (concessao por permissao), nao um papel novo no banco - assim o
 * catalogo de permissoes continua sendo uma afirmacao completa de quem pode o
 * que (MODULE_SYSTEM.md 8).
 */
export const ROLES = ["viewer", "operator", "manager", "admin", "owner"] as const;
export type Role = (typeof ROLES)[number];

/** Acesso de um usuario a uma empresa, com o papel que ele tem la. */
export const userCompanyAccess = pgTable(
  "user_company_access",
  {
    id: primaryId(),
    userId: idRef("user_id")
      .notNull()
      .references(() => users.id),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    role: varchar("role", { length: 16 }).notNull().$type<Role>(),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
  },
  (t) => [
    uniqueIndex("uq_user_company").on(t.userId, t.companyId),
    index("ix_user_company_user").on(t.userId),
    index("ix_user_company_company").on(t.companyId),
  ],
);

/**
 * Acesso a filiais especificas.
 *
 * Ausencia de linha significa acesso a TODAS as filiais da empresa - o caso
 * comum, e o que evita exigir manutencao de vinculo a cada filial nova. Havendo
 * ao menos uma linha, o acesso passa a ser exatamente o conjunto listado.
 */
export const userBranchAccess = pgTable(
  "user_branch_access",
  {
    id: primaryId(),
    userId: idRef("user_id")
      .notNull()
      .references(() => users.id),
    branchId: idRef("branch_id")
      .notNull()
      .references(() => branches.id),
    ...auditColumns,
  },
  (t) => [
    uniqueIndex("uq_user_branch").on(t.userId, t.branchId),
    index("ix_user_branch_user").on(t.userId),
  ],
);

/**
 * Familia de refresh tokens de uma sessao.
 *
 * Cada refresh gira o token e encadeia no anterior. Se um token ja consumido
 * reaparecer, alguem esta usando uma copia roubada: a familia inteira e
 * revogada, nao apenas aquele token (SECURITY.md 2).
 */
export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: primaryId(),
    userId: idRef("user_id")
      .notNull()
      .references(() => users.id),
    /** Agrupa toda a cadeia de rotacao originada de um login. */
    familyId: idRef("family_id").notNull(),
    /**
     * Empresa em que esta sessao foi aberta.
     *
     * Guardada aqui porque o refresh precisa devolver o usuario a MESMA
     * empresa em que ele entrou. Sem isto, um usuario com acesso a duas
     * empresas trocava de empresa - e de papel - a cada renovacao de token,
     * silenciosamente.
     */
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    /** SHA-256 do token. O token em si nunca e persistido. */
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: instant("expires_at").notNull(),
    consumedAt: instant("consumed_at"),
    revokedAt: instant("revoked_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
    createdIp: varchar("created_ip", { length: 64 }),
  },
  (t) => [
    uniqueIndex("uq_refresh_token_hash").on(t.tokenHash),
    index("ix_refresh_user").on(t.userId),
    index("ix_refresh_family").on(t.familyId),
  ],
);

/**
 * Token de recuperacao de senha: uso unico, vida curta.
 *
 * Guardamos apenas o hash, pela mesma razao do refresh: um vazamento do banco
 * nao pode entregar um token utilizavel.
 */
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: primaryId(),
    userId: idRef("user_id")
      .notNull()
      .references(() => users.id),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    expiresAt: instant("expires_at").notNull(),
    usedAt: instant("used_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_reset_token_hash").on(t.tokenHash), index("ix_reset_user").on(t.userId)],
);
