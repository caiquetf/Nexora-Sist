import { z } from "zod";

/**
 * Formato da licenca do NEXORA (LICENSING.md 4).
 *
 * UM formato serve aos DOIS modelos de cobranca, e `billing_model` determina
 * quais campos temporais valem - e, sobretudo, o que acontece no vencimento, que
 * e radicalmente diferente entre eles:
 *
 *   subscription  `valid_until` e o direito de USO. Vencido, degrada (6.1).
 *   perpetual     nao tem `valid_until`. O uso NUNCA expira; `maintenance_until`
 *                 governa apenas atualizacao e suporte (6.2).
 *
 * Confundir os dois e o erro mais caro possivel nesta area: bloquear uma licenca
 * perpetua e quebra de contrato. O tipo separa os dois de forma que o
 * compilador ajude - `validUntil` simplesmente nao existe na perpetua, entao
 * codigo que tentasse verificar vencimento de uso numa perpetua nao compila.
 */

export const EDITIONS = ["starter", "professional", "business", "enterprise"] as const;
export type Edition = (typeof EDITIONS)[number];

export const BILLING_MODELS = ["subscription", "perpetual"] as const;
export type BillingModel = (typeof BILLING_MODELS)[number];

/**
 * Edicoes em que a perpetua e permitida (LICENSING.md 4.3).
 *
 * Perpetua exige negociacao e valor de entrada mais alto; so faz sentido
 * comercial nas edicoes superiores. A regra e do EMISSOR, nao do cliente: quem
 * verifica uma licenca ja emitida nao a recusa por isso - recusar aqui puniria o
 * cliente por um erro do fabricante, e a licenca esta assinada, portanto foi
 * autorizada. O emissor e quem impede a combinacao (ver tools/licensing).
 */
export const PERPETUAL_EDITIONS: readonly Edition[] = ["business", "enterprise"];

/** `NXR-XXXX-XXXX-XXXX` - ver `installation.ts`. */
const INSTALLATION_CODE = /^NXR-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}$/;

const instant = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "data ISO 8601 inválida")
  .transform((v) => new Date(v));

const limitsSchema = z.object({
  /** Conta usuarios ATIVOS. `null` = ilimitado (edicao Enterprise). */
  users: z.number().int().positive().nullable(),
  companies: z.number().int().positive().nullable(),
  branches: z.number().int().positive().nullable(),
});

/**
 * Bandeiras de recurso.
 *
 * Aberto de proposito - um recurso novo entra na licenca sem alterar este
 * schema, e licenca antiga continua valida com ele ausente. `strict()` aqui
 * faria toda licenca emitida antes de um recurso novo passar a ser invalida na
 * atualizacao seguinte, o que derrubaria clientes em dia.
 */
const featuresSchema = z.record(z.string(), z.boolean());

const commonFields = {
  license_id: z.string().min(1),
  installation_id: z.string().regex(INSTALLATION_CODE, "código de instalação inválido"),
  customer: z.object({
    name: z.string().min(1),
    document: z.string().min(1),
  }),
  edition: z.enum(EDITIONS),
  /** Modulos contratados. O kernel (`core`) nunca depende da licenca. */
  modules: z.array(z.string()).readonly(),
  limits: limitsSchema,
  features: featuresSchema,
  /** Faixa de versoes do kernel a que esta licenca da direito. */
  engine: z.string().min(1),
  issued_at: instant,
  /** Identifica a chave que assinou, para permitir rotacao (LICENSING.md 4.4). */
  key_id: z.string().min(1),
};

const subscriptionSchema = z.object({
  ...commonFields,
  billing_model: z.literal("subscription"),
  /** Direito de USO. Vencido, entra na degradacao da 6.1. */
  valid_until: instant,
  /** Dias de carencia depois do vencimento, antes de restringir. */
  grace_days: z.number().int().min(0).default(30),
});

const perpetualSchema = z.object({
  ...commonFields,
  billing_model: z.literal("perpetual"),
  /**
   * Quando o direito permanente foi adquirido. PRESERVADO em toda renovacao: e
   * a prova do direito, e reescreve-lo apagaria justamente o que o cliente
   * comprou.
   */
  perpetual_since: instant,
  /** Governa APENAS atualizacao e suporte. Nunca o uso. */
  maintenance_until: instant,
});

export const licenseSchema = z.discriminatedUnion("billing_model", [
  subscriptionSchema,
  perpetualSchema,
]);

export type License = z.infer<typeof licenseSchema>;
export type SubscriptionLicense = z.infer<typeof subscriptionSchema>;
export type PerpetualLicense = z.infer<typeof perpetualSchema>;

export function isPerpetual(license: License): license is PerpetualLicense {
  return license.billing_model === "perpetual";
}

/** Data em que a assinatura deixa a carencia e passa a restringir. */
export function graceEndsAt(license: SubscriptionLicense): Date {
  return new Date(license.valid_until.getTime() + license.grace_days * 86_400_000);
}

/**
 * Data em que a assinatura passa de RESTRITO para SOMENTE LEITURA.
 *
 * A 6.1 desenha os dois estagios com a mesma duracao da carencia contratada, em
 * vez de fixar 30 dias: uma licenca com carencia negociada de 60 dias mantem a
 * proporcao, e o cliente nunca cai para somente leitura antes do que o desenho
 * da politica promete.
 */
export function readOnlyStartsAt(license: SubscriptionLicense): Date {
  return new Date(graceEndsAt(license).getTime() + license.grace_days * 86_400_000);
}
