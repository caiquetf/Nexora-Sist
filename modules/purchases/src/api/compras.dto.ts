import { z } from "zod";
import { ESTADOS_DA_COMPRA } from "../domain/estado.js";

/**
 * O que entra pela borda HTTP em Compras.
 *
 * Dinheiro e quantidade chegam como STRING e continuam string ate o banco:
 * `number` em JavaScript e ponto flutuante binario, e num pedido essa diferenca
 * vira o centavo que nao fecha com a nota do fornecedor.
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

/**
 * A condicao de pagamento, na borda.
 *
 * O formato e conferido aqui e a semantica em `domain/parcelas.ts` - a ordem
 * dos prazos, o teto de dias. Duas conferencias porque sao duas coisas: esta
 * recusa o que nem parece uma condicao, e a outra recusa a que parece e nao e.
 */
const condicaoDePagamento = z
  .string()
  .trim()
  .max(200)
  .refine(
    (v) => v.length === 0 || /^\d+(\/\d+)*$/.test(v),
    'condição de pagamento: use dias separados por barra, como "30/60/90"',
  )
  .transform((v) => (v.length === 0 ? null : v))
  .nullable()
  .optional();

/** `YYYY-MM-DD`, e nao `z.coerce.date()`: a data e do calendario, sem hora nem fuso. */
const dataDoCalendario = z
  .string()
  .trim()
  .refine((v) => v.length === 0 || /^\d{4}-\d{2}-\d{2}$/.test(v), "data: use o formato AAAA-MM-DD")
  .transform((v) => (v.length === 0 ? null : v))
  .nullable()
  .optional();

export const ESTADO_DA_COMPRA = z.enum(ESTADOS_DA_COMPRA);

export const itemDeCompraSchema = z.object({
  productId: z.uuid(),
  quantity: quantidade,
  /** Em branco, usa o último custo conhecido - congelado no documento. */
  unitPrice: decimal("preço unitário"),
  discount: decimal("desconto"),
});
export type ItemDeCompraInput = z.infer<typeof itemDeCompraSchema>;

const baseCompra = z.object({
  branchId: z.uuid(),
  supplierId: z.uuid(),
  warehouseId: z.uuid().optional(),
  buyerId: z.uuid().optional(),
  paymentTerms: condicaoDePagamento,
  expectedAt: dataDoCalendario,
  discount: decimal("desconto"),
  freight: decimal("frete"),
  insurance: decimal("seguro"),
  otherCosts: decimal("outras despesas"),
  notes: opcional(2000),
  items: z.array(itemDeCompraSchema).min(1, "inclua ao menos um item").max(500),
});

export const createOrderSchema = baseCompra;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const updateOrderSchema = baseCompra;
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;

/**
 * A mudanca de estado.
 *
 * O enum aceita os cinco estados, e o servico recusa os dois de recebimento com
 * uma mensagem que diz o que fazer no lugar. Recusar aqui, na validacao, daria
 * "valor inválido" - correto e inutil para quem esta tentando marcar um pedido
 * como recebido e precisa saber que o caminho e registrar a remessa.
 */
export const transitionSchema = z.object({
  to: ESTADO_DA_COMPRA,
  reason: opcional(500),
});
export type TransitionInput = z.infer<typeof transitionSchema>;

/** Uma linha da remessa que chegou. */
export const linhaRecebidaSchema = z.object({
  orderItemId: z.uuid(),
  quantity: quantidade,
  /** O preço da nota, quando difere do negociado. Em branco, usa o do pedido. */
  unitPrice: decimal("preço da nota"),
});
export type LinhaRecebidaInput = z.infer<typeof linhaRecebidaSchema>;

/**
 * O recebimento.
 *
 * Frete, seguro e despesa aqui sao os REAIS - o que a nota cobrou -, e sao eles
 * que entram no custo da mercadoria. Os do pedido sao previsao.
 */
export const receiptSchema = z.object({
  warehouseId: z.uuid(),
  supplierDocument: opcional(60),
  receivedAt: dataDoCalendario,
  freight: decimal("frete"),
  insurance: decimal("seguro"),
  otherCosts: decimal("outras despesas"),
  discount: decimal("desconto"),
  notes: opcional(2000),
  items: z.array(linhaRecebidaSchema).min(1, "inclua ao menos um item").max(500),
});
export type ReceiptInput = z.infer<typeof receiptSchema>;

export const listOrdersSchema = z.object({
  status: ESTADO_DA_COMPRA.optional(),
  supplierId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type ListOrdersQuery = z.infer<typeof listOrdersSchema>;

/** Uma linha da nota de entrada. */
export const itemDaNotaSchema = z.object({
  productId: z.uuid(),
  quantity: quantidade,
  unitPrice: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,6})?$/, "preço da nota: use ponto e no máximo 6 casas"),
  discount: decimal("desconto do item"),
  supplierCode: opcional(60),
  salePrice: decimal("preço de venda"),
});

/**
 * A nota do fornecedor lancada de uma vez (entrada por nota).
 *
 * A data e obrigatoria, e nao "hoje" por padrao: a nota lancada na segunda com
 * data de sexta vence as parcelas contando da sexta.
 */
export const entradaPorNotaSchema = z.object({
  branchId: z.uuid(),
  supplierId: z.uuid(),
  warehouseId: z.uuid(),
  invoiceNumber: z
    .string()
    .trim()
    .min(1, "informe o número da nota")
    .max(20)
    .regex(/^[0-9A-Za-z.-]+$/, "número da nota: só letras, números, ponto e traço"),
  invoiceSeries: opcional(5),
  invoiceKey: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s/g, ""))
    .refine((v) => v.length === 0 || /^\d{44}$/.test(v), "a chave de acesso tem 44 dígitos")
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  receivedAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "data da nota: use o formato AAAA-MM-DD"),
  freight: decimal("frete"),
  insurance: decimal("seguro"),
  otherCosts: decimal("outras despesas"),
  discount: decimal("desconto"),
  generatePayable: z.boolean(),
  paymentTerms: condicaoDePagamento,
  notes: opcional(2000),
  items: z.array(itemDaNotaSchema).min(1, "inclua ao menos um item").max(500),
});
export type EntradaPorNotaInput = z.infer<typeof entradaPorNotaSchema>;

export const codigosDoFornecedorSchema = z.object({
  codes: z
    .string()
    .trim()
    .max(20_000)
    .transform((v) =>
      v
        .split(",")
        .map((c) => c.trim())
        .filter((c) => c.length > 0)
        .slice(0, 500),
    ),
});
