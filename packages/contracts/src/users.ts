import { z } from "zod";
import { booleanoDeQueryCom } from "./query.js";

/**
 * Usuarios e acesso por empresa.
 *
 * Um usuario e da INSTALACAO, nao de uma empresa: o mesmo contador de uma rede
 * pode atender tres lojas, e duplicar a pessoa em cada uma significaria tres
 * senhas, tres bloqueios e tres desativacoes a lembrar. O que e por empresa e o
 * VINCULO, com o papel dentro dela.
 */

export const ROLE_VALUES = ["viewer", "operator", "manager", "admin", "owner"] as const;
export const roleSchema = z.enum(ROLE_VALUES);
export type RoleValue = z.infer<typeof roleSchema>;

/**
 * Senha: minimo 12 caracteres.
 *
 * Sem exigencia de simbolo, digito e maiuscula. Regra de composicao produz
 * `Senha@123` - curta, previsivel e presente em qualquer lista de vazamento -
 * enquanto uma frase longa resiste muito mais. Comprimento e o unico fator que
 * sempre ajuda (SECURITY.md 2).
 */
export const passwordSchema = z
  .string()
  .min(12, "a senha precisa de pelo menos 12 caracteres")
  .max(256, "a senha e longa demais");

export const emailSchema = z.string().trim().toLowerCase().email("e-mail invalido").max(320);

export const createUserSchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(1, "informe o nome").max(200),
  password: passwordSchema,
  role: roleSchema,
  /**
   * Filiais que o usuario alcanca. VAZIO significa TODAS as filiais da empresa -
   * o caso comum, e o que evita manutencao de vinculo a cada filial nova.
   */
  branchIds: z.array(z.uuid()).default([]),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  role: roleSchema.optional(),
  isActive: z.boolean().optional(),
  branchIds: z.array(z.uuid()).optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const listUsersQuerySchema = z.object({
  /** Busca por nome ou e-mail. */
  search: z.string().trim().max(200).optional(),
  includeInactive: booleanoDeQueryCom(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

export interface UserSummary {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: RoleValue;
  /** Ativo NESTA empresa: o vinculo e a conta precisam estar ativos. */
  readonly isActive: boolean;
  readonly lastLoginAt: string | null;
  /** Vazio = todas as filiais da empresa. */
  readonly branchIds: readonly string[];
}

export interface UserPage {
  readonly items: readonly UserSummary[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

/**
 * Quantos usuarios ativos a licenca permite, e quantos existem.
 *
 * A interface mostra isto ANTES de o administrador tentar criar o de numero
 * onze e receber uma recusa - descobrir o teto no meio do cadastro e a pior hora.
 */
export interface UserSeats {
  readonly used: number;
  /** `null` = ilimitado (edicao Enterprise). */
  readonly limit: number | null;
}
