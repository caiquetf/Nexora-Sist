/**
 * Contratos compartilhados entre a API e a interface web.
 *
 * Este pacote existe para que um campo renomeado no backend quebre o build do
 * frontend, em vez de virar um erro em producao (ARCHITECTURE.md 2.2).
 * Ele nao contem regra de negocio, apenas o formato dos dados que cruzam a
 * fronteira HTTP.
 */
export * from "./health.js";
export * from "./error.js";
export * from "./query.js";
export * from "./data.js";
export * from "./patch.js";
export * from "./users.js";
export * from "./companies.js";
export * from "./permissions.js";
export * from "./audit.js";
export * from "./fiscal.js";
