import { booleanoDeQuery, parcialParaPatch } from "@nexora/contracts";
import { z } from "zod";
import { ESTADOS_DA_VENDA } from "../domain/estado.js";
import { FORMAS_DO_SINAL } from "../domain/sinal.js";

/**
 * O que entra pela borda HTTP em Vendas.
 *
 * Dinheiro e quantidade chegam como STRING e continuam string ate o banco:
 * `number` em JavaScript e ponto flutuante binario, e num pedido essa diferenca
 * vira o centavo que nao fecha com a nota.
 */

const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

const decimal = (rotulo: string) =>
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

const quantidade = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, "quantidade: use ponto e no máximo 6 casas")
  .refine((v) => Number.parseFloat(v) > 0, "a quantidade precisa ser maior que zero");

export const ESTADO_DA_VENDA = z.enum(ESTADOS_DA_VENDA);

/**
 * Uma data AAAA-MM-DD que EXISTE.
 *
 * O formato sozinho aceita "2026-02-30", e o banco recusaria com erro de
 * conversao - um 500 para o que e um erro de digitacao. So a ida e volta pelo
 * calendario prova a data (`new Date` rolaria o dia excedente calado).
 */
const dataQueExiste = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "data: use AAAA-MM-DD")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "essa data não existe");

/** Data prometida: vazio apaga. */
const previsao = z
  .union([z.literal(""), dataQueExiste])
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

const valorPositivo = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, "valor: use ponto e no máximo 6 casas")
  .refine((v) => /[1-9]/.test(v), "o valor precisa ser maior que zero");

/** Sinal recebido, ou devolvido. */
export const depositSchema = z.object({
  amount: valorPositivo,
  method: z.enum(FORMAS_DO_SINAL),
  notes: opcional(500),
});
export type DepositInput = z.infer<typeof depositSchema>;

/** Muda so a data prometida - vale tambem no pedido ja confirmado. */
export const expectedDateSchema = z.object({ expectedDate: previsao });
export type ExpectedDateInput = z.infer<typeof expectedDateSchema>;

export const itemSchema = z.object({
  productId: z.uuid(),
  quantity: quantidade,
  /** Em branco, usa o preço de tabela do produto - congelado no documento. */
  unitPrice: decimal("preço unitário"),
  discount: decimal("desconto"),
});
export type ItemInput = z.infer<typeof itemSchema>;

const baseVenda = z.object({
  branchId: z.uuid(),
  customerId: z.uuid(),
  warehouseId: z.uuid().optional(),
  salespersonId: z.uuid().optional(),
  commissionRate: decimal("comissão"),
  discount: decimal("desconto"),
  addition: decimal("acréscimo"),
  freight: decimal("frete"),
  notes: opcional(2000),
  expectedDate: previsao,
  // Um orcamento sem itens nao e uma proposta.
  items: z.array(itemSchema).min(1, "inclua ao menos um item").max(500),
});

export const createOrderSchema = baseVenda;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const updateOrderSchema = baseVenda;
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;

/** A mudanca de estado, com o motivo que a tela pede em cancelamento. */
export const transitionSchema = z.object({
  to: ESTADO_DA_VENDA,
  reason: opcional(500),
});
export type TransitionInput = z.infer<typeof transitionSchema>;

export const listOrdersSchema = z.object({
  status: ESTADO_DA_VENDA.optional(),
  customerId: z.uuid().optional(),
  /** So as encomendas em aberto (pedido confirmado), pela data prometida. */
  encomendas: booleanoDeQuery.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type ListOrdersQuery = z.infer<typeof listOrdersSchema>;

/** Mantido para quem edita parcialmente um rascunho pela API. */
export const patchOrderSchema = parcialParaPatch(baseVenda);
export type PatchOrderInput = z.infer<typeof patchOrderSchema>;

/**
 * Percentual de limite de desconto, como texto com ponto: "20" ou "7.5".
 * Virgula e recusada em vez de lida pela metade.
 */
const limitePercentual = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, "use um número como 20 ou 7.5")
  .refine((v) => Number(v) <= 100, "no máximo 100");

export const defaultLimitSchema = z.object({ defaultLimitPercent: limitePercentual });
export type DefaultLimitInput = z.infer<typeof defaultLimitSchema>;

/** `null` e sem limite. Para voltar ao padrao da loja, DELETE. */
export const userLimitSchema = z.object({ limitPercent: limitePercentual.nullable() });
export type UserLimitInput = z.infer<typeof userLimitSchema>;

/**
 * O desconto de pagamento da loja. As formas sao as do caixa; repetir uma
 * nao muda nada, e a lista vazia so faz sentido com percentual zero.
 */
export const paymentDiscountSchema = z
  .object({
    paymentDiscountPercent: limitePercentual,
    paymentDiscountMethods: z
      .array(z.enum(["cash", "pix", "debit", "credit", "voucher", "other"]))
      .max(6)
      .transform((formas) => [...new Set(formas)]),
  })
  .refine((v) => Number(v.paymentDiscountPercent) === 0 || v.paymentDiscountMethods.length > 0, {
    message: "escolha ao menos uma forma de pagamento",
    path: ["paymentDiscountMethods"],
  });
export type PaymentDiscountInput = z.infer<typeof paymentDiscountSchema>;

/**
 * A regra do cartao fidelidade. Selos em inteiro: "10 selos" nao tem meio
 * selo, e `Number.isInteger` (via `.int()`) recusa "10.5" e "dez" sem deixar
 * `NaN` passar por comparacao nenhuma (CLAUDE.md).
 */
export const loyaltyProgramSchema = z.object({
  isActive: z.boolean(),
  stepAmount: valorPositivo,
  stampsForReward: z.number().int().min(1).max(1000),
  rewardAmount: valorPositivo,
});
export type LoyaltyProgramInput = z.infer<typeof loyaltyProgramSchema>;

export const listLoyaltyCardsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListLoyaltyCardsQuery = z.infer<typeof listLoyaltyCardsSchema>;
