import { booleanoDeQueryCom, parcialParaPatch } from "@nexora/contracts";
import { z } from "zod";
import { TIPOS_DE_MOVIMENTO, ORIGENS_DE_MOVIMENTO } from "../domain/movimento.js";

/**
 * O que entra pela borda HTTP no Estoque.
 *
 * A quantidade chega como STRING e continua string ate o banco, como o
 * dinheiro: `number` em JavaScript e ponto flutuante binario, e num estoque
 * essa diferenca vira contagem que nao fecha por um milesimo.
 */

const texto = (max: number) => z.string().trim().min(1).max(max);

/** Texto opcional que pode ser LIMPO: vazio vira `null`, e nao `undefined`. */
const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

/** Quantidade positiva, com no maximo seis casas. Zero nao e movimento. */
const quantidade = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, "quantidade: use ponto e no máximo 6 casas")
  .refine((v) => Number.parseFloat(v) > 0, "a quantidade precisa ser maior que zero");

const decimalOpcional = (rotulo: string) =>
  z
    .string()
    .trim()
    .refine(
      (v) => v.length === 0 || /^\d+(\.\d{1,6})?$/.test(v),
      `${rotulo}: use ponto e no máximo 6 casas`,
    )
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

export const TIPO_DE_MOVIMENTO = z.enum(TIPOS_DE_MOVIMENTO);
export const ORIGEM_DE_MOVIMENTO = z.enum(ORIGENS_DE_MOVIMENTO);

const baseDeposito = z.object({
  branchId: z.uuid(),
  // Curto e estavel: entra no romaneio e na etiqueta.
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(1)
    .max(16)
    .regex(/^[A-Z0-9-]+$/, "use letras, dígitos e hífen, sem espaço"),
  name: texto(120),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const createWarehouseSchema = baseDeposito;
export type CreateWarehouseInput = z.infer<typeof createWarehouseSchema>;

export const updateWarehouseSchema = parcialParaPatch(baseDeposito);
export type UpdateWarehouseInput = z.infer<typeof updateWarehouseSchema>;

export const createMoveSchema = z
  .object({
    warehouseId: z.uuid(),
    productId: z.uuid(),
    kind: TIPO_DE_MOVIMENTO,
    quantity: quantidade,
    unitCost: decimalOpcional("custo unitário"),
    origin: ORIGEM_DE_MOVIMENTO.default("manual"),
    referenceId: z.uuid().optional(),
    notes: opcional(500),
    // Quando o fato ACONTECEU, que nao e quando foi digitado: a contagem de
    // segunda pode ser lancada na terca.
    occurredAt: z.coerce.date().optional(),
  })
  .superRefine((dados, ctx) => {
    // Data no futuro e quase sempre erro de digitacao no ano, e o efeito e
    // cruel: o movimento some do periodo que a pessoa esta conferindo.
    if (dados.occurredAt && dados.occurredAt.getTime() > Date.now() + 60_000) {
      ctx.addIssue({
        code: "custom",
        path: ["occurredAt"],
        message: "a data do movimento não pode estar no futuro",
      });
    }
  });
export type CreateMoveInput = z.infer<typeof createMoveSchema>;

export const reverseMoveSchema = z.object({ reason: opcional(500) });
export type ReverseMoveInput = z.infer<typeof reverseMoveSchema>;

export const listBalancesSchema = z.object({
  productId: z.uuid().optional(),
  belowMinimum: booleanoDeQueryCom(false),
});
export type ListBalancesQuery = z.infer<typeof listBalancesSchema>;

export const reconcileSchema = z.object({
  /** `false` apenas RELATA; `true` reescreve o saldo divergente a partir do livro. */
  fix: booleanoDeQueryCom(false),
});
export type ReconcileInput = z.infer<typeof reconcileSchema>;
