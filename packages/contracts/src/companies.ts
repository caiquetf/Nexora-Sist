import { z } from "zod";
import { roleSchema } from "./users.js";

/**
 * Empresas e filiais.
 *
 * A empresa e a fronteira do isolamento: todo dado de negocio pertence a uma.
 * A filial e uma subdivisao operacional dentro dela - loja, deposito, unidade -
 * e serve para separar movimento e numeracao, nunca para isolar dado.
 */

/**
 * CNPJ ou CPF, apenas digitos.
 *
 * Guardado sem pontuacao de proposito: pontuacao e formatacao de tela, e
 * guardar `12.345.678/0001-90` e `12345678000190` como valores diferentes faria
 * a mesma empresa ser cadastrada duas vezes sem o indice unico perceber.
 */
export const documentSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ""))
  .refine((v) => v.length === 11 || v.length === 14, "informe um CPF (11) ou CNPJ (14 digitos)");

/** ISO 4217. Maiusculas, tres letras. */
export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "moeda no formato ISO 4217, como BRL");

export const createCompanySchema = z.object({
  legalName: z.string().trim().min(1, "informe a razao social").max(300),
  tradeName: z.string().trim().max(300).optional(),
  document: documentSchema,
  baseCurrency: currencySchema.default("BRL"),
  /** Nome da matriz, criada junto: uma empresa sem filial nao opera. */
  headquartersName: z.string().trim().min(1).max(200).default("Matriz"),
});
export type CreateCompanyInput = z.infer<typeof createCompanySchema>;

export const updateCompanySchema = z.object({
  legalName: z.string().trim().min(1).max(300).optional(),
  tradeName: z.string().trim().max(300).nullable().optional(),
  baseCurrency: currencySchema.optional(),
});
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

export const createBranchSchema = z.object({
  /** Curto e estavel: entra na numeracao de documento. */
  code: z.string().trim().min(1).max(16),
  name: z.string().trim().min(1).max(200),
  document: documentSchema.optional(),
});
export type CreateBranchInput = z.infer<typeof createBranchSchema>;

export const updateBranchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  document: documentSchema.nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;

export interface CompanySummary {
  readonly id: string;
  readonly legalName: string;
  readonly tradeName: string | null;
  readonly document: string;
  readonly baseCurrency: string;
  readonly isActive: boolean;
  /** O papel de quem consultou, nesta empresa. Ausente quando nao ha vinculo. */
  readonly role?: z.infer<typeof roleSchema>;
}

export interface BranchSummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly document: string | null;
  readonly isHeadquarters: boolean;
  readonly isActive: boolean;
}

/** Quantas empresas e filiais a licenca permite, e quantas existem. */
export interface TenancySeats {
  readonly companies: { readonly used: number; readonly limit: number | null };
  /**
   * Filiais contadas NESTA empresa.
   *
   * O teto de filiais da licenca vale POR EMPRESA, e nao somado na instalacao:
   * uma edicao que vende tres empresas e dez filiais vendendo dez no total
   * daria pouco mais de tres por empresa, o que nao e o que a tabela de edicoes
   * comunica. Decisao comercial registrada em LICENSING.md 7.
   */
  readonly branches: { readonly used: number; readonly limit: number | null };
}
