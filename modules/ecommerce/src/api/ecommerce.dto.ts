import { z } from "zod";
import { MOTIVOS_DE_RECUSA } from "../domain/pedido.js";

/**
 * O formato do que cruza a fronteira HTTP da Loja.
 *
 * Sem framework de proposito: a interface importa estes schemas por
 * `@nexora/module-ecommerce/contracts`, e um `import` de NestJS aqui arrastaria
 * megabytes de servidor para o bundle de uma tela.
 */

/** Decimal como TEXTO, na escala do banco. Nunca `number`. */
const decimal = z
  .string()
  .trim()
  .regex(/^-?\d+(\.\d{1,6})?$/, "informe um número com até 6 casas decimais");

const decimalPositivo = decimal.refine(
  (v) => Number.parseFloat(v) > 0,
  "precisa ser maior que zero",
);

/**
 * A consulta da VITRINE, e por que o limite tem teto aqui.
 *
 * Esta e a unica entrada anonima do sistema. Sem teto, `?limite=999999` faria
 * qualquer pessoa na internet pedir o catalogo inteiro quantas vezes quisesse -
 * e cada pedido custa tres consultas em lote. O teto nao substitui limite de
 * requisicoes no nginx; ele evita que UMA requisicao seja cara.
 */
export const consultaDaVitrineSchema = z.object({
  busca: z.string().trim().max(120).optional(),
  // `coerce` porque query string e sempre texto. `int` porque "1.5" nao e
  // pagina, e `NaN` atravessaria toda comparacao sem reclamar (CLAUDE.md).
  limite: z.coerce.number().int().min(1).max(200).optional(),
});
export type ConsultaDaVitrine = z.infer<typeof consultaDaVitrineSchema>;

export const listarPedidosSchema = z.object({
  status: z.enum(["recebido", "aceito", "recusado", "cancelado"]).optional(),
  limite: z.coerce.number().int().min(1).max(200).optional(),
});
export type ListarPedidosQuery = z.infer<typeof listarPedidosSchema>;

export const canalSchema = z.object({
  code: z.string().trim().min(1).max(30),
  name: z.string().trim().min(1).max(120),
  branchId: z.uuid(),
  warehouseId: z.uuid(),
  kind: z.enum(["storefront", "marketplace"]).optional(),
  /**
   * A chave publica: so letras, numeros e hifen.
   *
   * Ela vai na URL da vitrine. Aceitar barra, ponto ou espaco criaria enderecos
   * ambiguos - e uma chave com `/` partiria a rota em duas.
   */
  publicKey: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{3,64}$/, "use letras minúsculas, números e hífen, de 3 a 64 caracteres")
    .nullish(),
  /**
   * O NOME da variavel de ambiente com a credencial - nunca a credencial.
   *
   * O formato recusa qualquer coisa que nao pareca um nome de variavel, e isso
   * e uma rede: alguem que colar o token aqui por engano recebe um erro de
   * validacao em vez de gravar um segredo no banco, no backup e na tela de quem
   * tem leitura.
   */
  credentialRef: z
    .string()
    .trim()
    .regex(
      /^[A-Z][A-Z0-9_]{2,79}$/,
      "informe o NOME da variável de ambiente (ex.: NEXORA_CANAL_ML_TOKEN), e não o valor dela",
    )
    .nullish(),
  safetyStock: decimal.nullish(),
  isActive: z.boolean().optional(),
});
export type CanalInput = z.infer<typeof canalSchema>;

export const canalParcialSchema = canalSchema.partial();
export type CanalParcialInput = z.infer<typeof canalParcialSchema>;

export const anuncioSchema = z.object({
  productId: z.uuid(),
  title: z.string().trim().max(200).nullish(),
  description: z.string().trim().max(4000).nullish(),
  price: decimalPositivo.nullish(),
  safetyStock: decimal.nullish(),
});
export type AnuncioInput = z.infer<typeof anuncioSchema>;

export const pedidoRecebidoSchema = z.object({
  channelId: z.uuid(),
  externalId: z.string().trim().min(1).max(120),
  externalNumber: z.string().trim().max(60).nullish(),
  placedAt: z.coerce.date().nullish(),
  customerName: z.string().trim().min(1).max(200),
  customerDocument: z.string().trim().max(20).nullish(),
  customerEmail: z.email().max(160).nullish(),
  customerPhone: z.string().trim().max(30).nullish(),
  shippingAddress: z.string().trim().max(500).nullish(),
  shippingCity: z.string().trim().max(120).nullish(),
  shippingState: z.string().trim().length(2).nullish(),
  shippingZip: z.string().trim().max(9).nullish(),
  freight: decimal.nullish(),
  discount: decimal.nullish(),
  channelTotal: decimal.nullish(),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        quantity: decimalPositivo,
        unitPrice: decimal,
        discount: decimal.nullish(),
      }),
    )
    .min(1, "um pedido sem itens não é um pedido"),
});
export type PedidoRecebidoInput = z.infer<typeof pedidoRecebidoSchema>;

export const aceiteSchema = z.object({
  /** O parceiro do cadastro que vai receber a venda. Escolhido por uma pessoa. */
  customerId: z.uuid(),
});
export type AceiteInput = z.infer<typeof aceiteSchema>;

export const recusaSchema = z.object({
  motivo: z.enum(MOTIVOS_DE_RECUSA),
  observacao: z.string().trim().max(500).nullish(),
});
export type RecusaInput = z.infer<typeof recusaSchema>;

export const cancelamentoSchema = z.object({
  observacao: z.string().trim().max(500).nullish(),
});
export type CancelamentoInput = z.infer<typeof cancelamentoSchema>;
