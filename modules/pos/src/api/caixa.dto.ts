import { z } from "zod";
import { ESTADOS_DA_SESSAO, FORMAS_DE_PAGAMENTO, TIPOS_DE_MOVIMENTO } from "../domain/caixa.js";

/**
 * O que entra pela borda HTTP no PDV.
 *
 * Dinheiro e quantidade chegam como STRING e continuam string ate o banco:
 * `number` em JavaScript e ponto flutuante binario, e num caixa essa diferenca
 * vira o centavo que nao fecha na conferencia do turno.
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

/** Valor obrigatorio e positivo: sangria de zero nao e movimento. */
const valorPositivo = (rotulo: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,6})?$/, `${rotulo}: use ponto e no máximo 6 casas`)
    .refine((v) => Number.parseFloat(v) > 0, `${rotulo} precisa ser maior que zero`);

/** Valor obrigatorio que PODE ser zero: a gaveta pode abrir e fechar vazia. */
const valorNaoNegativo = (rotulo: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,6})?$/, `${rotulo}: use ponto e no máximo 6 casas`);

const quantidade = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, "quantidade: use ponto e no máximo 6 casas")
  .refine((v) => Number.parseFloat(v) > 0, "a quantidade precisa ser maior que zero");

export const ESTADO_DA_SESSAO = z.enum(ESTADOS_DA_SESSAO);
export const TIPO_DE_MOVIMENTO = z.enum(TIPOS_DE_MOVIMENTO);
export const FORMA_DE_PAGAMENTO = z.enum(FORMAS_DE_PAGAMENTO);

export const openSessionSchema = z.object({
  terminalId: z.uuid(),
  /** O fundo de troco contado na abertura. Zero é legítimo. */
  openingAmount: valorNaoNegativo("fundo de troco").optional().default("0"),
  notes: opcional(2000),
});
export type OpenSessionInput = z.infer<typeof openSessionSchema>;

export const cashMovementSchema = z.object({
  kind: TIPO_DE_MOVIMENTO,
  amount: valorPositivo("valor"),
  // Obrigatorio, e nao opcional: uma sangria sem motivo e dinheiro que saiu com
  // autorizacao e sem explicacao, e a conferencia nao distingue isso de desvio.
  reason: z.string().trim().min(3, "informe o motivo").max(500),
});
export type CashMovementInput = z.infer<typeof cashMovementSchema>;

export const closeSessionSchema = z.object({
  countedAmount: valorNaoNegativo("valor contado"),
  differenceReason: opcional(500),
});
export type CloseSessionInput = z.infer<typeof closeSessionSchema>;

/**
 * O item do cupom vem pelo CODIGO, e nao pelo id.
 *
 * E o que o leitor de codigo de barras entrega, e e o que o operador digita
 * quando a etiqueta esta rasgada. Exigir um uuid aqui obrigaria a tela a
 * resolver o produto antes de somar ao cupom - uma ida ao servidor por bipada,
 * com a fila esperando.
 */
export const itemDoCupomSchema = z.object({
  codigo: z.string().trim().min(1, "bipe ou digite o código").max(60),
  quantity: quantidade,
  discount: decimal("desconto"),
});
export type ItemDoCupomInput = z.infer<typeof itemDoCupomSchema>;

export const pagamentoSchema = z.object({
  method: FORMA_DE_PAGAMENTO,
  amount: valorPositivo("valor"),
  /** Autorização do cartão, id do pix: o que se cita quando a operadora contesta. */
  authorization: opcional(120),
});
export type PagamentoInput = z.infer<typeof pagamentoSchema>;

export const quickSaleSchema = z.object({
  /** Em branco, usa o consumidor padrão da empresa. */
  customerId: z.uuid().optional(),
  discount: decimal("desconto"),
  items: z.array(itemDoCupomSchema).min(1, "o cupom precisa de ao menos um item").max(500),
  // Pode vir vazio: a compra paga inteira com o premio do cartao fidelidade
  // nao tem forma de pagamento. Com total acima de zero, o servico recusa.
  payments: z.array(pagamentoSchema).max(10),
  /**
   * O cliente quis o desconto de pagamento da loja ("no Pix ou no dinheiro").
   * Booleano de JSON, e nao de query string: `z.boolean()` recusa "false" em
   * texto em vez de le-lo como verdadeiro (CLAUDE.md).
   */
  paymentDiscount: z.boolean().optional().default(false),
  /** Usa o premio do cartao fidelidade do cliente (exige `customerId`). */
  useLoyaltyReward: z.boolean().optional().default(false),
});
export type QuickSaleInput = z.infer<typeof quickSaleSchema>;

export const createTerminalSchema = z.object({
  branchId: z.uuid(),
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(120),
  warehouseId: z.uuid().optional(),
});
export type CreateTerminalInput = z.infer<typeof createTerminalSchema>;

export const listSessionsSchema = z.object({
  terminalId: z.uuid().optional(),
  status: ESTADO_DA_SESSAO.optional(),
  limite: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListSessionsQuery = z.infer<typeof listSessionsSchema>;

/**
 * O consumidor padrao do balcao.
 *
 * `null` explicito e apagar a preferencia - e nao "nao mexa": a diferenca
 * importa porque uma empresa que passa a identificar todo cliente precisa
 * conseguir desligar o padrao, e um campo omitido nao expressa isso.
 */
export const posSettingsSchema = z.object({
  defaultCustomerId: z.uuid().nullable(),
  /** Até quanto de diferença fecha o caixa sem justificativa. Zero: nenhuma. */
  differenceTolerance: valorNaoNegativo("tolerância").optional(),
});
export type PosSettingsInput = z.infer<typeof posSettingsSchema>;

/** O código bipado, para a tela resolver o produto antes de fechar o cupom. */
export const lookupProductSchema = z.object({
  codigo: z.string().trim().min(1, "bipe ou digite o código").max(60),
});
export type LookupProductQuery = z.infer<typeof lookupProductSchema>;

/**
 * O que se pode corrigir num terminal ja cadastrado.
 *
 * Existe porque o cadastro aceita terminal SEM depósito - e um terminal sem
 * depósito não vende. Sem esta rota, o conserto de um clique errado só
 * existiria no banco, e a filial ficaria com um caixa morto na lista.
 *
 * A FILIAL não entra: mudá-la moveria os turnos já fechados de estabelecimento,
 * e a numeração é por filial. Terminal na filial errada se desativa e se
 * cadastra de novo.
 */
export const updateTerminalSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  /** `null` explícito remove o depósito; omitido não mexe. */
  warehouseId: z.uuid().nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateTerminalInput = z.infer<typeof updateTerminalSchema>;

/**
 * Guardar a venda da tela em espera.
 *
 * So codigo e quantidade: preco e total ficam de fora de proposito - ao
 * retomar, cada codigo e resolvido de novo no catalogo, e um preco guardado
 * aqui seria um preco que ninguem aprovou se o cadastro mudasse no meio do dia.
 */
export const holdSaleSchema = z.object({
  label: z.string().trim().max(80).optional(),
  customerId: z.uuid().optional(),
  customerName: z.string().trim().max(200).optional(),
  items: z
    .array(
      z.object({
        codigo: z.string().trim().min(1, "bipe ou digite o código").max(60),
        quantity: quantidade,
      }),
    )
    .min(1, "não há o que guardar: a venda está vazia")
    .max(500),
});
export type HoldSaleInput = z.infer<typeof holdSaleSchema>;
