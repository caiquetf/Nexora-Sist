import { booleanoDeQueryCom, parcialParaPatch } from "@nexora/contracts";
import { z } from "zod";

/**
 * A borda HTTP da Central de Licencas.
 *
 * Os valores fechados (edicao, modelo, forma de pagamento) repetem os CHECK da
 * migration: recusar aqui da 400 com o campo certo, em vez de 500 com o nome
 * de uma constraint.
 */

export const EDICOES = ["starter", "professional", "business", "enterprise"] as const;
export const MODELOS = ["subscription", "perpetual"] as const;
export const FORMAS_DE_PAGAMENTO = ["pix", "cash", "card", "boleto", "transfer", "other"] as const;

/** `NXR-XXXX-XXXX-XXXX`, o mesmo alfabeto de `installation.ts` no kernel. */
export const CODIGO_DE_INSTALACAO =
  /^NXR-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}$/;

const texto = (max: number) =>
  z
    .string()
    .transform((v) => v.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(1, "não pode ficar em branco").max(max));

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

/** Limite: inteiro positivo, ou vazio = ilimitado. `Number.isInteger`, e nao `<`. */
const limite = z
  .union([z.literal(""), z.null(), z.coerce.number()])
  .transform((v) => (v === "" || v === null ? null : v))
  .refine((v) => v === null || (Number.isInteger(v) && v > 0 && v <= 100_000), {
    message: "use um número inteiro maior que zero, ou deixe vazio para ilimitado",
  });

const valor = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, "valor: use ponto e no máximo 6 casas");

const valorPositivo = valor.refine((v) => /[1-9]/.test(v), "o valor precisa ser maior que zero");

/**
 * Data AAAA-MM-DD que EXISTE: `new Date("2026-02-30")` rola para marco calado,
 * e so a ida e volta pelo formato prova que o dia existe (CLAUDE.md).
 */
export const dataQueExiste = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "data: use AAAA-MM-DD")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "essa data não existe");

/**
 * Ids de modulo: minusculas e hifen, como o gerador de modulo exige. A lista
 * nao e fechada aqui de proposito - um modulo novo precisa poder ser vendido
 * sem mudar a Central -, mas o servico confere contra os modulos instalados.
 */
const modulos = z
  .array(z.string().regex(/^[a-z][a-z0-9-]*$/, "módulo inválido"))
  .min(1, "escolha pelo menos um módulo")
  .max(50)
  .transform((lista) => [...new Set(lista)]);

const camposDoPlano = z.object({
  name: texto(80),
  edition: z.enum(EDICOES),
  billingModel: z.enum(MODELOS),
  modules: modulos,
  maxUsers: limite.default(null),
  maxBranches: limite.default(null),
  maxCompanies: limite.default(null),
  price: valor.default("0"),
  termMonths: z.coerce
    .number()
    .refine((v) => Number.isInteger(v) && v >= 1 && v <= 1200, "prazo: de 1 a 1200 meses"),
  graceDays: z.coerce
    .number()
    .refine((v) => Number.isInteger(v) && v >= 0 && v <= 90, "carência: de 0 a 90 dias")
    .default(15),
  isActive: z.boolean().default(true),
});

/** A regra do emissor (LICENSING.md 4.3), dita na hora de cadastrar o plano. */
const perpetuaSoNoTopo = (p: { billingModel?: string; edition?: string }) =>
  p.billingModel !== "perpetual" || p.edition === "business" || p.edition === "enterprise";

export const createPlanSchema = camposDoPlano.refine(perpetuaSoNoTopo, {
  message: "licença perpétua só nas edições Business e Enterprise",
  path: ["billingModel"],
});
export type CreatePlanInput = z.infer<typeof createPlanSchema>;

export const updatePlanSchema = parcialParaPatch(camposDoPlano);
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;

const camposDoCliente = z.object({
  name: texto(160),
  document: texto(30),
  phone: textoOpcional(40),
  email: textoOpcional(160),
  notes: textoOpcional(2000),
  isActive: z.boolean().default(true),
});
export const createClientSchema = camposDoCliente;
export type CreateClientInput = z.infer<typeof createClientSchema>;
export const updateClientSchema = parcialParaPatch(camposDoCliente);
export type UpdateClientInput = z.infer<typeof updateClientSchema>;

export const listClientsSchema = z.object({
  search: z.string().trim().max(160).optional(),
  includeInactive: booleanoDeQueryCom(false),
});
export type ListClientsQuery = z.infer<typeof listClientsSchema>;

/** O codigo chega como o cliente digitou: espacos e minusculas nao sao erro. */
const codigo = z
  .string()
  .transform((v) => v.replace(/\s+/g, "").toUpperCase())
  .pipe(z.string().regex(CODIGO_DE_INSTALACAO, "código no formato NXR-XXXX-XXXX-XXXX"));

const camposDaInstalacao = z.object({
  clientId: z.uuid(),
  code: codigo,
  label: textoOpcional(120),
  planId: z.uuid().nullable().default(null),
  notes: textoOpcional(2000),
  isActive: z.boolean().default(true),
});
export const createInstallationSchema = camposDaInstalacao;
export type CreateInstallationInput = z.infer<typeof createInstallationSchema>;
/** Cliente e codigo nao mudam: outra maquina e outra instalacao. */
export const updateInstallationSchema = parcialParaPatch(
  camposDaInstalacao.omit({ clientId: true, code: true }),
);
export type UpdateInstallationInput = z.infer<typeof updateInstallationSchema>;

/** O texto assinado pelo navegador. */
export const recordLicenseSchema = z.object({
  envelope: z
    .string()
    .trim()
    .min(10)
    .max(20_000)
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, "texto de licença inválido"),
  planId: z.uuid().nullable().default(null),
});
export type RecordLicenseInput = z.infer<typeof recordLicenseSchema>;

export const draftLicenseSchema = z.object({ planId: z.uuid().nullable().default(null) });
export type DraftLicenseInput = z.infer<typeof draftLicenseSchema>;

export const createChargeSchema = z.object({
  clientId: z.uuid(),
  installationId: z.uuid().nullable().default(null),
  description: texto(200),
  amount: valorPositivo,
  dueDate: dataQueExiste,
  notes: textoOpcional(2000),
});
export type CreateChargeInput = z.infer<typeof createChargeSchema>;

export const payChargeSchema = z.object({
  paidOn: dataQueExiste,
  paidAmount: valorPositivo,
  paymentMethod: z.enum(FORMAS_DE_PAGAMENTO),
});
export type PayChargeInput = z.infer<typeof payChargeSchema>;

export const cancelChargeSchema = z.object({ reason: texto(500) });
export type CancelChargeInput = z.infer<typeof cancelChargeSchema>;

export const SITUACOES_DE_COBRANCA = ["open", "overdue", "paid", "canceled"] as const;

export const listChargesSchema = z.object({
  clientId: z.uuid().optional(),
  status: z.enum(SITUACOES_DE_COBRANCA).optional(),
});
export type ListChargesQuery = z.infer<typeof listChargesSchema>;
