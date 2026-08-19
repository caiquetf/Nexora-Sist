import type { Env } from "../config/env";

/**
 * Recorte do ambiente que o licenciamento usa.
 *
 * Injetado em vez de lido direto, pela mesma razao do limitador de requisicoes:
 * um teste de unidade do licenciamento nao deveria precisar de DATABASE_URL nem
 * de par de chaves JWT para existir.
 */
export const LICENSE_ENV = Symbol("NEXORA_LICENSE_ENV");

export type LicenseEnv = Pick<
  Env,
  | "NODE_ENV"
  | "LICENSE_FILE_PATH"
  | "LICENSING_SERVER_URL"
  | "LICENSE_HEARTBEAT_MINUTES"
  | "LICENSE_PUBLIC_KEYS"
>;
