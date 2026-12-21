/**
 * NEXORA - kernel.
 *
 * Contem apenas o que toda instalacao tem, independente de edicao ou modulo
 * contratado (ARCHITECTURE.md 4.1). Nenhuma regra de vendas, estoque,
 * financeiro ou fiscal entra aqui.
 *
 * Teste de fronteira, aplicado em code review: se a definicao de um servico
 * precisa citar um conceito de negocio para ser explicada, ele nao pertence ao
 * kernel.
 */
export * from "./money/index.js";
export * from "./persistence/columns.js";
export * from "./persistence/db.js";
export * from "./persistence/scope.js";
export * from "./persistence/migrate.js";
export * from "./persistence/rls-guard.js";
export * from "./persistence/erros.js";
export * from "./tenancy/schema.js";
export * from "./identity/schema.js";
export * from "./identity/password.js";
export * from "./identity/tokens.js";
export * from "./authorization/permissions.js";
export * from "./audit/schema.js";
export * from "./audit/service.js";
export * from "./numbering/schema.js";
export * from "./numbering/service.js";
export * from "./modules/index.js";
export * from "./licensing/index.js";
export * from "./backup/index.js";
