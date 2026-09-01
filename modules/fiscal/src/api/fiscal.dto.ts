import { z } from "zod";

/**
 * Os corpos que a borda fiscal aceita.
 *
 * Pequenos de proposito: quase tudo que a nota carrega vem do documento de
 * origem e da regra tributaria, e nao de quem clicou. O que chega por aqui e a
 * DECISAO - qual venda, qual serie, qual justificativa.
 */

export const rascunhoDeVendaSchema = z.object({
  saleId: z.uuid(),
  seriesId: z.uuid(),
});
export type RascunhoDeVendaInput = z.infer<typeof rascunhoDeVendaSchema>;

/**
 * A justificativa de cancelamento tem minimo de 15 caracteres.
 *
 * Nao e regra nossa: e a SEFAZ que exige. Recusar aqui poupa o operador de
 * esperar a resposta para descobrir que escreveu pouco - e o banco tambem
 * recusa, porque a borda nao pode ser a unica guarda.
 */
export const cancelamentoSchema = z.object({
  justificativa: z
    .string()
    .trim()
    .min(15, "a SEFAZ exige ao menos 15 caracteres na justificativa")
    .max(255),
});
export type CancelamentoInput = z.infer<typeof cancelamentoSchema>;

export const SITUACOES = [
  "rascunho",
  "pendente",
  "transmitido",
  "autorizado",
  "rejeitado",
  "denegado",
  "cancelado",
  "inutilizado",
] as const;

export const listarDocumentosSchema = z.object({
  situacao: z.enum(SITUACOES).optional(),
  limite: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListarDocumentosQuery = z.infer<typeof listarDocumentosSchema>;

export const criarSerieSchema = z.object({
  branchId: z.uuid(),
  model: z.enum(["55", "65"]),
  series: z.coerce.number().int().min(0).max(999),
  environment: z.enum(["1", "2"]).default("2"),
  /**
   * Prazo de cancelamento em horas. Vem da UF, e nao do software - 24 h na
   * maioria dos estados e diferente em alguns.
   */
  cancelWindowHours: z.coerce.number().int().min(1).max(720).default(24),
});
export type CriarSerieInput = z.infer<typeof criarSerieSchema>;

/**
 * O que se pode MUDAR numa serie ja criada.
 *
 * Tres campos, e a lista curta e o ponto. Modelo e numero da serie ficam de
 * fora: troca-los numa linha que ja emitiu faria os documentos antigos
 * apontarem para uma serie que nao e a deles, e a chave de acesso ja gravada
 * passaria a discordar do cadastro. Serie errada se DESATIVA.
 *
 * O proximo numero tambem nao esta aqui, e nunca vai estar: a numeracao mora em
 * `document_sequences`, sem lacuna. Uma rota que o ajustasse seria um botao para
 * abrir buraco na numeracao fiscal - e buraco so e aceito com inutilizacao
 * registrada junto a SEFAZ.
 */
export const atualizarSerieSchema = z
  .object({
    environment: z.enum(["1", "2"]).optional(),
    cancelWindowHours: z.coerce.number().int().min(1).max(720).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "informe ao menos um campo para alterar",
  });
export type AtualizarSerieInput = z.infer<typeof atualizarSerieSchema>;

/** Aliquota como TEXTO, na escala do banco. Nunca `number` (CLAUDE.md). */
const aliquota = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,10})?$/, "informe um percentual com até 10 casas decimais");

/**
 * A regra tributaria.
 *
 * As cinco dimensoes do alvo aceitam NULO como curinga, e vence a mais
 * especifica que casa - a precedencia e decidida pelo banco, por coluna gerada.
 * A borda nao a recalcula nem a valida: mandar o peso daqui criaria um segundo
 * lugar decidindo qual regra ganha, e os dois divergiriam.
 */
export const regraTributariaSchema = z.object({
  productId: z.uuid().nullish(),
  ncm: z
    .string()
    .trim()
    .regex(/^\d{8}$/, "o NCM tem 8 dígitos")
    .nullish(),
  destinationState: z.string().trim().length(2).nullish(),
  customerProfile: z.string().trim().max(30).nullish(),
  operation: z.string().trim().max(30).nullish(),
  cfop: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "o CFOP tem 4 dígitos")
    .nullish(),

  /**
   * CST (2 digitos) ou CSOSN (3 digitos) - e nunca os dois.
   *
   * Qual dos dois vale depende do REGIME da empresa, e quem decide isso e o
   * dominio (`conferirSituacao`), no servico. A borda aceita o formato; a
   * recusa por regime vem com a frase que diz o que usar no lugar.
   */
  icmsSituation: z
    .string()
    .trim()
    .regex(/^\d{2,3}$/, "informe o CST (2 dígitos) ou o CSOSN (3 dígitos)"),

  icmsRate: aliquota.optional(),
  icmsBaseReduction: aliquota.optional(),
  fcpRate: aliquota.optional(),
  icmsStRate: aliquota.optional(),
  mva: aliquota.optional(),
  icmsStBaseReduction: aliquota.optional(),
  ipiRate: aliquota.optional(),
  pisRate: aliquota.optional(),
  cofinsRate: aliquota.optional(),
  ipiInIcmsBase: z.boolean().optional(),
});
export type RegraTributariaInput = z.infer<typeof regraTributariaSchema>;
