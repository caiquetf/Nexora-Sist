import { z } from "zod";
import { textoDeAtributo } from "./attributes.dto.js";

/**
 * Tabelas de preco pela borda HTTP.
 *
 * Percentual e preco chegam como TEXTO decimal com ponto: numero de ponto
 * flutuante nao entra em dinheiro (CLAUDE.md, "Dinheiro e numeracao"). Virgula
 * e recusada em vez de interpretada: "1.234,5" e "1,234.5" sao a mesma
 * sequencia de digitos com dois sentidos.
 */
const percentual = z
  .string()
  .trim()
  .regex(/^-?\d{1,4}(\.\d{1,4})?$/, "use um número como -10 ou 12.5")
  // Mesmo limite do CHECK do banco: a mensagem sai aqui, e nao como erro 500.
  .refine((v) => Number(v) > -100 && Number(v) <= 1000, "entre -99.99 e 1000");

const preco = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, "use ponto: 12.50");

const observacao = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === "" ? null : v));

export const createPriceTableSchema = z.object({
  name: textoDeAtributo(60),
  adjustmentPercent: percentual.default("0"),
  notes: observacao.nullable().optional(),
});
export type CreatePriceTableInput = z.infer<typeof createPriceTableSchema>;

export const updatePriceTableSchema = z.object({
  name: textoDeAtributo(60).optional(),
  adjustmentPercent: percentual.optional(),
  isActive: z.boolean().optional(),
  notes: observacao.nullable().optional(),
});
export type UpdatePriceTableInput = z.infer<typeof updatePriceTableSchema>;

export const priceTableItemSchema = z.object({ price: preco });
export type PriceTableItemInput = z.infer<typeof priceTableItemSchema>;

export const partnerPriceTableSchema = z.object({
  priceTableId: z.string().uuid().nullable(),
});
export type PartnerPriceTableInput = z.infer<typeof partnerPriceTableSchema>;
