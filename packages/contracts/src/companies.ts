import { z } from "zod";
import type { RegimeTributario } from "./fiscal.js";
import {
  cepSchema,
  cnaeSchema,
  codigoMunicipioSchema,
  inscricaoSchema,
  regimeTributarioSchema,
  ufSchema,
} from "./fiscal.js";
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
  /**
   * O regime tributario (CRT da NF-e).
   *
   * Nulavel porque quem ainda nao emite nota nao precisa escolher, e escolher
   * errado e pior do que nao escolher: no Simples a mercadoria sai com CSOSN e
   * sem ICMS destacado, fora dele com CST e ICMS destacado. Errar aqui produz
   * uma nota que a SEFAZ autoriza e o fisco glosa depois.
   */
  taxRegime: regimeTributarioSchema.nullable().optional(),
});
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

/**
 * O emitente: o que a nota fiscal exige do ESTABELECIMENTO.
 *
 * Na filial, e nao na empresa, porque quem emite a nota e o estabelecimento -
 * e o municipio dele determina o ISS, a aliquota interna do ICMS e o DIFAL da
 * operacao interestadual. Guardar na empresa faria a segunda filial emitir com
 * o endereco da primeira, e o erro so apareceria na fiscalizacao.
 *
 * Tudo opcional: quem nao emite nota cadastra filial sem endereco. Quem exige
 * o preenchimento e a EMISSAO, que recusa dizendo qual campo falta.
 */
const emitenteShape = {
  stateRegistration: inscricaoSchema.nullable().optional(),
  municipalRegistration: inscricaoSchema.nullable().optional(),
  stRegistration: inscricaoSchema.nullable().optional(),
  cnae: cnaeSchema.nullable().optional(),

  zipCode: cepSchema.nullable().optional(),
  street: z.string().trim().max(300).nullable().optional(),
  number: z.string().trim().max(60).nullable().optional(),
  complement: z.string().trim().max(300).nullable().optional(),
  district: z.string().trim().max(300).nullable().optional(),
  cityCode: codigoMunicipioSchema.nullable().optional(),
  city: z.string().trim().max(300).nullable().optional(),
  state: ufSchema.nullable().optional(),
  phone: z.string().trim().max(20).nullable().optional(),
};

/** As chaves do emitente, na ordem em que a tela as apresenta. */
export const CAMPOS_DO_EMITENTE = Object.keys(emitenteShape) as readonly (keyof EmitenteInput)[];

export const emitenteSchema = z.object(emitenteShape);
export type EmitenteInput = z.infer<typeof emitenteSchema>;

export const createBranchSchema = z.object({
  ...emitenteShape,
  /** Curto e estavel: entra na numeracao de documento. */
  code: z.string().trim().min(1).max(16),
  name: z.string().trim().min(1).max(200),
  document: documentSchema.optional(),
});
export type CreateBranchInput = z.infer<typeof createBranchSchema>;

export const updateBranchSchema = z.object({
  ...emitenteShape,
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
  /** CRT da NF-e. Nulo enquanto a empresa nao declarar o regime. */
  readonly taxRegime: RegimeTributario | null;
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

  readonly stateRegistration: string | null;
  readonly municipalRegistration: string | null;
  readonly stRegistration: string | null;
  readonly cnae: string | null;

  readonly zipCode: string | null;
  readonly street: string | null;
  readonly number: string | null;
  readonly complement: string | null;
  readonly district: string | null;
  readonly cityCode: string | null;
  readonly city: string | null;
  readonly state: string | null;
  readonly phone: string | null;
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
