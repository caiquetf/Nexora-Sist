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
  /**
   * O saldo deste deposito pode ficar negativo?
   *
   * Bloquear (padrao) mantem o estoque confiavel; permitir mantem o balcao
   * andando quando a nota de entrada chega depois da venda. As duas escolhas
   * sao legitimas, e o produto nao decide pelo cliente.
   */
  allowNegative: z.boolean().default(false),
});

export const createWarehouseSchema = baseDeposito;
export type CreateWarehouseInput = z.infer<typeof createWarehouseSchema>;

export const updateWarehouseSchema = parcialParaPatch(baseDeposito);
export type UpdateWarehouseInput = z.infer<typeof updateWarehouseSchema>;

export const createMoveSchema = z
  .object({
    warehouseId: z.uuid(),
    productId: z.uuid(),
    /**
     * So entrada e saida comuns. Ajuste, quebra e transferencia tem rota e
     * permissao proprias; aceitar esses tipos aqui deixaria quem so pode
     * lancar entrada e saida ajustar saldo ou dar baixa por quebra pela porta
     * dos fundos.
     */
    kind: z.enum(["in", "out"]),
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

/**
 * Ajuste tem schema PROPRIO, com o tipo restrito.
 *
 * O controller antes remapeava "o que nao for `adjust_out` vira `adjust_in`", e
 * isso transformava um `kind: "out"` - valido no schema geral - em ENTRADA de
 * estoque. Restringir aqui recusa o corpo errado na borda, com a mensagem no
 * campo, em vez de aceitar e fazer o contrario do pedido.
 */
export const adjustmentSchema = z.object({
  warehouseId: z.uuid(),
  productId: z.uuid(),
  kind: z.enum(["adjust_in", "adjust_out"]),
  quantity: quantidade,
  notes: opcional(500),
  occurredAt: z.coerce.date().optional(),
});
export type AdjustmentInput = z.infer<typeof adjustmentSchema>;

/** A quebra: o motivo e obrigatorio, e o custo vem do estoque, nunca do corpo. */
export const lossSchema = z.object({
  warehouseId: z.uuid(),
  productId: z.uuid(),
  quantity: quantidade,
  reason: z.string().trim().min(3, "diga o que aconteceu").max(500),
  occurredAt: z.coerce.date().optional(),
});
export type LossInput = z.infer<typeof lossSchema>;

export const listLossesSchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    warehouseId: z.uuid().optional(),
  })
  .superRefine((dados, ctx) => {
    if (dados.from > dados.to) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "o fim vem antes do início" });
    }
  });
export type ListLossesQuery = z.infer<typeof listLossesSchema>;

export const reverseMoveSchema = z.object({ reason: opcional(500) });
export type ReverseMoveInput = z.infer<typeof reverseMoveSchema>;

export const transferSchema = z
  .object({
    origemId: z.uuid(),
    destinoId: z.uuid(),
    productId: z.uuid(),
    quantity: quantidade,
    notes: opcional(500),
    occurredAt: z.coerce.date().optional(),
  })
  .superRefine((dados, ctx) => {
    if (dados.origemId === dados.destinoId) {
      ctx.addIssue({
        code: "custom",
        path: ["destinoId"],
        message: "a origem e o destino são o mesmo depósito",
      });
    }
  });
export type TransferInput = z.infer<typeof transferSchema>;

/** Minimo e maximo do produto NESTE deposito. Vazio limpa o limite. */
export const setLimitsSchema = z
  .object({
    warehouseId: z.uuid(),
    productId: z.uuid(),
    // Ausente e "nao mexa"; vazio e "apague". Ver ARCHITECTURE.md 6.1.
    minimum: decimalOpcional("estoque mínimo"),
    maximum: decimalOpcional("estoque máximo"),
  })
  .superRefine((dados, ctx) => {
    // Maximo abaixo do minimo nao e um limite: e um alerta que nunca desliga.
    if (
      dados.minimum &&
      dados.maximum &&
      Number.parseFloat(dados.maximum) < Number.parseFloat(dados.minimum)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["maximum"],
        message: "o máximo não pode ser menor que o mínimo",
      });
    }
  });
export type SetLimitsInput = z.infer<typeof setLimitsSchema>;

export const openCountSchema = z.object({
  warehouseId: z.uuid(),
  notes: opcional(500),
});
export type OpenCountInput = z.infer<typeof openCountSchema>;

export const countItemSchema = z.object({
  productId: z.uuid(),
  /** Contado pode ser ZERO: "não achei nenhum" é uma contagem legítima. */
  countedQuantity: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,6})?$/, "quantidade: use ponto e no máximo 6 casas"),
  notes: opcional(500),
});
export type CountItemInput = z.infer<typeof countItemSchema>;

export const listBalancesSchema = z.object({
  productId: z.uuid().optional(),
  warehouseId: z.uuid().optional(),
  belowMinimum: booleanoDeQueryCom(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListBalancesQuery = z.infer<typeof listBalancesSchema>;

/** A consulta de contagens: o filtro precisa ser um id, e nao qualquer texto. */
export const listCountsSchema = z.object({ warehouseId: z.uuid().optional() });
export type ListCountsQuery = z.infer<typeof listCountsSchema>;

export const reconcileSchema = z.object({
  /** `false` apenas RELATA; `true` reescreve o saldo divergente a partir do livro. */
  fix: booleanoDeQueryCom(false),
});
export type ReconcileInput = z.infer<typeof reconcileSchema>;
