import { z } from "zod";

/**
 * Contratos de entrada da autenticacao.
 *
 * Zod aqui e nao class-validator, pelo mesmo motivo do resto do projeto: o
 * schema e a unica fonte da verdade sobre o formato aceito.
 */

export const loginSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(1024),
  /**
   * Opcional quando o usuario tem acesso a uma unica empresa. Com mais de uma,
   * a escolha e explicita: adivinhar qual empresa o usuario quis abrir seria
   * mostrar dado da empresa errada a alguem que trabalha em duas.
   */
  companyId: z.string().uuid().optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const refreshSchema = z.object({ refreshToken: z.string().min(1) });
export type RefreshInput = z.infer<typeof refreshSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  // 12 caracteres, sem expiracao forcada (SECURITY.md 2).
  newPassword: z.string().min(12).max(1024),
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const requestResetSchema = z.object({ email: z.string().email().max(320) });
export type RequestResetInput = z.infer<typeof requestResetSchema>;

export const confirmResetSchema = z.object({
  token: z.string().min(1),
  newPassword: z.string().min(12).max(1024),
});
export type ConfirmResetInput = z.infer<typeof confirmResetSchema>;
