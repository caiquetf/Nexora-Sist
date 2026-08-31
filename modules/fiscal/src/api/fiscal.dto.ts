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
