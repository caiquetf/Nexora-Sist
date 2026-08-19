import { z } from "zod";

/**
 * Envelope de erro unico da API (ARCHITECTURE.md 6.1).
 *
 * `code` e estavel e serve ao integrador; `message` e legivel e vai ao usuario
 * final; `traceId` correlaciona com o log tecnico sem expor detalhe interno
 * (SECURITY.md 4).
 */
export const apiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.array(z.object({ field: z.string(), message: z.string() })).default([]),
  traceId: z.string(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

/** Codigos de erro estaveis. Renomear qualquer um destes e quebra de contrato. */
export const ApiErrorCode = {
  UNAUTHENTICATED: "UNAUTHENTICATED",
  MODULE_NOT_LICENSED: "MODULE_NOT_LICENSED",
  /**
   * O modulo esta contratado, mas esta empresa nao o ativou. Distinto do
   * anterior de proposito: um e conversa comercial com o fabricante, o outro e
   * uma chave que o proprio administrador do cliente liga.
   */
  MODULE_NOT_ACTIVE: "MODULE_NOT_ACTIVE",
  PERMISSION_DENIED: "PERMISSION_DENIED",
  /**
   * A licenca esta num estado que nao permite esta operacao - vencida ha muito
   * (somente leitura), ou vencida o bastante para suspender configuracao. NUNCA
   * aparece em leitura, exportacao ou backup: esses nao dependem de licenca em
   * estado nenhum (LICENSING.md 2).
   */
  LICENSE_STATE: "LICENSE_STATE",
  OUT_OF_SCOPE: "OUT_OF_SCOPE",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  RATE_LIMITED: "RATE_LIMITED",
  INTERNAL: "INTERNAL",
} as const;
export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode];
