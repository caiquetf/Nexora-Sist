import { booleanoDeQueryCom, parcialParaPatch } from "@nexora/contracts";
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

/**
 * Texto opcional que pode ser LIMPO.
 *
 * Vazio vira `null`, e nao `undefined`: num PATCH, `undefined` e "nao mexa" e
 * `null` e "apague". Enquanto os dois eram a mesma coisa, corrigir um codigo de
 * barras errado apagando o campo nao fazia nada - a API respondia 200 e o
 * codigo continuava la, o que so aparece no balcao.
 */
const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

/** Decimal como texto: aceita `1234.56`, recusa `1,56` e `1e3`. Vazio limpa. */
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

/** Um id de categoria, ou vazio para TIRAR o produto da categoria. */
const categoriaOpcional = () =>
  z
    .union([z.literal(""), z.uuid()])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const PRODUCT_KIND = z.enum(["product", "service"]);

const baseProduto = z.object({
  sku: texto(60),
  barcode: opcional(20),
  name: texto(200),
  description: opcional(4000),
  kind: PRODUCT_KIND.default("product"),
  categoryId: categoriaOpcional(),
  unitId: z.uuid(),

  labelName: opcional(30),
  labelModel: z.enum(["produto", "roupa"]).optional(),
  purchasePrice: decimal("preço de compra"),
  costExtraPercent: decimal("custo financeiro (%)").refine(
    (v) => v === null || v === undefined || Number(v) <= 1000,
    "custo financeiro (%): no máximo 1000",
  ),
  costPrice: decimal("preço de custo"),
  salePrice: decimal("preço de venda"),

  /**
   * Teto de desconto do produto: em percentual OU em reais por unidade, nunca
   * os dois (CHECK no banco, migration registry:0008). Vazio tira o teto.
   */
  maxDiscountPercent: decimal("desconto máximo (%)").refine(
    (v) => v === null || v === undefined || Number(v) <= 100,
    "desconto máximo: no máximo 100%",
  ),
  maxDiscountAmount: decimal("desconto máximo (R$)"),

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
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  cest: z
    .string()
    .trim()
    .transform((v) => v.replace(/[^0-9]/g, ""))
    .refine((v) => v.length === 0 || v.length === 7, "CEST tem 7 dígitos")
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),
  taxOrigin: z
    .string()
    .trim()
    .regex(/^[0-8]?$/, "origem vai de 0 a 8")
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional(),

  isActive: z.boolean().default(true),

  /**
   * O produto principal, quando este e uma variacao dele. Vazio desfaz o
   * vinculo. A regra de um nivel so mora no banco (migration 0006).
   */
  variantOf: categoriaOpcional(),

  /**
   * O valor de cada atributo, por TEXTO: o formulario aceita um santo novo
   * digitado ali, e o servico cria o valor se ele ainda nao existe. Valor
   * vazio tira o atributo do produto. Na edicao, a lista SUBSTITUI a anterior;
   * ausente, nao mexe.
   */
  attributes: z
    .array(
      z.object({
        attributeId: z.uuid(),
        value: z
          .string()
          .transform((v) => v.trim().replace(/\s+/g, " "))
          .pipe(z.string().max(120)),
      }),
    )
    .max(30)
    .default([]),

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
  valor: string | null | undefined,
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

/** Um valor por atributo: "20 cm" e "30 cm" juntos e erro de cadastro. */
/** Um teto so: "ate R$ 15" e "ate 10%" juntos seriam duas respostas. */
function conferirTeto(
  dados: { maxDiscountPercent?: string | null; maxDiscountAmount?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (dados.maxDiscountPercent && dados.maxDiscountAmount) {
    ctx.addIssue({
      code: "custom",
      path: ["maxDiscountAmount"],
      message: "Escolha o limite em percentual OU em reais, não os dois.",
    });
  }
}

function conferirAtributos(
  dados: { attributes?: { attributeId: string }[] },
  ctx: z.RefinementCtx,
) {
  const vistos = new Set<string>();
  (dados.attributes ?? []).forEach((a, i) => {
    if (vistos.has(a.attributeId)) {
      ctx.addIssue({
        code: "custom",
        path: ["attributes", i, "attributeId"],
        message: "este atributo já foi informado",
      });
    }
    vistos.add(a.attributeId);
  });
}

// Na criacao o SKU pode vir vazio: o servico gera o numero do produto e dele
// tira o SKU e o codigo de barras (domain/gtin.ts, codigoDeBarrasDaLoja). Na
// edicao continua obrigatorio quando enviado - vazio ali apagaria o codigo.
export const createProductSchema = baseProduto
  .extend({ sku: opcional(60) })
  .superRefine((dados, ctx) => {
    conferirGtin(dados.barcode, ["barcode"], ctx);
    conferirAtributos(dados, ctx);
    conferirTeto(dados, ctx);
    dados.units.forEach((u, i) => conferirGtin(u.barcode, ["units", i, "barcode"], ctx));
    conferirUnidades(dados, ctx);
  });
export type CreateProductInput = z.infer<typeof createProductSchema>;

// `parcialParaPatch` e nao `partial()`: o `partial` do Zod nao tira os
// `.default()`, e um PATCH so com o nome chegava ao servico com `units: []` -
// apagando as unidades alternativas do produto. Ver contracts/src/patch.ts.
export const updateProductSchema = parcialParaPatch(baseProduto).superRefine((dados, ctx) => {
  conferirGtin(dados.barcode, ["barcode"], ctx);
  conferirAtributos(dados, ctx);
  conferirTeto(dados, ctx);
  (dados.units ?? []).forEach((u, i) => conferirGtin(u.barcode, ["units", i, "barcode"], ctx));
  conferirUnidades(dados, ctx);
});
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const listProductsSchema = z.object({
  q: opcional(200),
  /**
   * Codigo EXATO - SKU ou codigo de barras.
   *
   * Diferente de `q`, que busca por palavra do nome: quem bipa um codigo quer
   * aquele produto, e nao os que se parecem com ele. Sem esta consulta, a tela
   * pedia os 50 primeiros resultados de `q` e comparava em JavaScript - e um
   * SKU curto que fosse prefixo do NOME de muitos produtos ficava de fora da
   * janela de 50, com a tela dizendo "nenhum produto com o código" para um
   * produto que existe.
   */
  code: opcional(60),
  categoryId: z.uuid().optional(),
  /** "Todos os produtos com Santo = Sao Bento". */
  attributeValueId: z.uuid().optional(),
  kind: PRODUCT_KIND.optional(),
  includeInactive: booleanoDeQueryCom(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type ListProductsQuery = z.infer<typeof listProductsSchema>;

export const createCategorySchema = z.object({
  name: texto(120),
  // Vazio e "categoria de primeiro nivel", que e o caso comum: quem cria a
  // primeira categoria nao tem pai para escolher.
  parentId: categoriaOpcional(),
  isActive: z.boolean().default(true),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z.object({
  name: texto(120).optional(),
  // `null` - ou o vazio que a tela manda - move a categoria para a raiz.
  // `undefined` deixa onde esta: sao coisas diferentes, e confundi-las moveria
  // a arvore inteira sem pedido.
  parentId: categoriaOpcional(),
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

// Mesmo motivo do produto: com `partial()`, renomear a unidade zerava as casas
// decimais dela - e a quantidade em estoque passava a ser arredondada.
export const updateUnitSchema = parcialParaPatch(createUnitSchema);
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;
