import { z } from "zod";

const modelo = z.enum(["produto", "roupa"]);
// Inteiro de verdade: "3abc" e 2.5 nao viram 3 etiquetas.
const quantidade = z.number().int().min(1).max(999);

export const incluirNaFilaSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            productId: z.string().uuid(),
            quantity: quantidade,
            // Sem modelo, vale o tipo de etiqueta da ficha do produto.
            model: modelo.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict();
export type IncluirNaFilaInput = z.infer<typeof incluirNaFilaSchema>;

export const alterarItemDaFilaSchema = z
  .object({ quantity: quantidade.optional(), model: modelo.optional() })
  .strict()
  .refine((v) => v.quantity !== undefined || v.model !== undefined, {
    message: "Informe a quantidade ou o modelo.",
  });
export type AlterarItemDaFilaInput = z.infer<typeof alterarItemDaFilaSchema>;

/** `DELETE ?model=roupa`: tira da fila so as que acabaram de ser impressas. */
export const limparFilaSchema = z.object({ model: modelo.optional() }).strict();
export type LimparFilaInput = z.infer<typeof limparFilaSchema>;
