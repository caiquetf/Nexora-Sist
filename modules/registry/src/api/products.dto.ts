import { booleanoDeQueryCom } from "@nexora/contracts";
import { z } from "zod";
import { normalizarGtin, validarGtin } from "../domain/gtin.js";

/**
 * O que entra pela borda HTTP no cadastro de produto.
 *
 * O dinheiro chega como STRING e continua string ate o banco. `number` em
 * JavaScript e ponto flutuante binario: `0.1 + 0.2` nao e `0.3`, e num ERP essa
 * diferenca vira centavo que ninguem explica. O Zod so confere o formato.
 */

const texto = (max: number) => z.string().trim().min(1).max(max);
const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length === 0 ? undefined : v))
    .optional();

/** Decimal como texto: aceita `1234.56`, recusa `1,56` e `1e3`. */
const decimal = (rotulo: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,6})?$/, `${rotulo}: use ponto e no máximo 6 casas`)
    .optional();

export const PRODUCT_KIND = z.enum(["product", "service"]);

const baseProduto = z.object({
  sku: texto(60),
  barcode: opcional(20),
  name: texto(200),
  description: opcional(4000),
  kind: PRODUCT_KIND.default("product"),
  categoryId: z.uuid().optional(),
  unitId: z.uuid(),

  costPrice: decimal("preço de custo"),
  salePrice: decimal("preço de venda"),

  netWeight: decimal("peso líquido"),
  grossWeight: decimal("peso bruto"),
  width: decimal("largura"),
  height: decimal("altura"),
  depthCm: decimal("profundidade"),

  // NCM e oito digitos, sempre. Errar aqui e multa, nao aviso - e o erro so
  // aparece na fiscalizacao, meses depois.
  ncm: z
    .string()
    .trim()
    .transform((v) => v.replace(/[^0-9]/g, ""))
    .refine((v) => v.length === 0 || v.length === 8, "NCM tem 8 dígitos")
    .transform((v) => (v.length === 0 ? undefined : v))
    .optional(),
  cest: z
    .string()
    .trim()
    .transform((v) => v.replace(/[^0-9]/g, ""))
    .refine((v) => v.length === 0 || v.length === 7, "CEST tem 7 dígitos")
    .transform((v) => (v.length === 0 ? undefined : v))
    .optional(),
  taxOrigin: z
    .string()
    .trim()
    .regex(/^[0-8]?$/, "origem vai de 0 a 8")
    .transform((v) => (v.length === 0 ? undefined : v))
    .optional(),

  isActive: z.boolean().default(true),

  /** Unidades alternativas, com o fator para a base. */
  units: z
    .array(
      z.object({
        unitId: z.uuid(),
        factor: z
          .string()
          .trim()
          .regex(/^\d+(\.\d{1,10})?$/, "fator: use ponto e no máximo 10 casas")
          // Fator zero dividiria por zero na conversao de volta.
          .refine((v) => Number.parseFloat(v) > 0, "o fator precisa ser maior que zero"),
        barcode: opcional(20),
      }),
    )
    .max(20)
    .default([]),
});

/**
 * Codigo de barras coerente.
 *
 * O codigo errado nao aparece no cadastro: aparece meses depois, no balcao,
 * quando o leitor bipa e nao acha nada - com o cliente na frente e a fila atras.
 */
function conferirGtin(
  valor: string | undefined,
  caminho: (string | number)[],
  ctx: z.RefinementCtx,
) {
  if (!valor) return;
  if (!validarGtin(normalizarGtin(valor))) {
    ctx.addIssue({
      code: "custom",
      path: caminho,
      message: "código de barras inválido: confira o dígito verificador",
    });
  }
}

/** A mesma unidade nao entra duas vezes com fatores diferentes. */
function conferirUnidades(
  dados: { unitId?: string; units?: { unitId: string }[] },
  ctx: z.RefinementCtx,
) {
  const alternativas = dados.units ?? [];
  const vistas = new Set<string>();
  alternativas.forEach((u, i) => {
    if (vistas.has(u.unitId)) {
      ctx.addIssue({
        code: "custom",
        path: ["units", i, "unitId"],
        message: "esta unidade já foi declarada",
      });
    }
    vistas.add(u.unitId);
    // A unidade base ja e 1 por definicao; declara-la de novo com outro fator
    // faria a conversao depender de qual linha a consulta trouxesse primeiro.
    if (dados.unitId && u.unitId === dados.unitId) {
      ctx.addIssue({
        code: "custom",
        path: ["units", i, "unitId"],
        message: "a unidade base não entra na lista de alternativas",
      });
    }
  });
}

export const createProductSchema = baseProduto.superRefine((dados, ctx) => {
  conferirGtin(dados.barcode, ["barcode"], ctx);
  dados.units.forEach((u, i) => conferirGtin(u.barcode, ["units", i, "barcode"], ctx));
  conferirUnidades(dados, ctx);
});
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = baseProduto.partial().superRefine((dados, ctx) => {
  conferirGtin(dados.barcode, ["barcode"], ctx);
  (dados.units ?? []).forEach((u, i) => conferirGtin(u.barcode, ["units", i, "barcode"], ctx));
  conferirUnidades(dados, ctx);
});
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const listProductsSchema = z.object({
  q: opcional(200),
  categoryId: z.uuid().optional(),
  kind: PRODUCT_KIND.optional(),
  includeInactive: booleanoDeQueryCom(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type ListProductsQuery = z.infer<typeof listProductsSchema>;

export const createCategorySchema = z.object({
  name: texto(120),
  parentId: z.uuid().optional(),
  isActive: z.boolean().default(true),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z.object({
  name: texto(120).optional(),
  // `null` explicito move a categoria para a raiz. `undefined` deixa onde esta -
  // sao coisas diferentes, e confundi-las moveria a arvore inteira sem pedido.
  parentId: z.uuid().nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

export const createUnitSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(1)
    .max(6)
    .regex(/^[A-Z0-9]+$/, "use letras e dígitos, sem espaço"),
  name: texto(60),
  decimals: z.coerce.number().int().min(0).max(6).default(0),
  isActive: z.boolean().default(true),
});
export type CreateUnitInput = z.infer<typeof createUnitSchema>;

export const updateUnitSchema = createUnitSchema.partial();
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;
