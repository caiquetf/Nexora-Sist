import { z } from "zod";

/**
 * Atributos de produto pela borda HTTP.
 *
 * O texto e normalizado AQUI - espacos nas pontas e espacos repetidos -, e nao
 * so comparado sem caixa no banco: "30  cm" e "30 cm" passariam pelo indice
 * unico como dois tamanhos, e o filtro separaria pecas iguais.
 */
export const textoDeAtributo = (max: number) =>
  z
    .string()
    .transform((v) => v.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(1, "não pode ficar em branco").max(max));

export const createAttributeSchema = z.object({
  name: textoDeAtributo(60),
  position: z.coerce.number().int().min(0).max(999).default(0),
  /** Valores ja na criacao: o pacote do segmento e a tela mandam a lista junta. */
  values: z.array(textoDeAtributo(120)).max(500).default([]),
});
export type CreateAttributeInput = z.infer<typeof createAttributeSchema>;

export const updateAttributeSchema = z.object({
  name: textoDeAtributo(60).optional(),
  position: z.coerce.number().int().min(0).max(999).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateAttributeInput = z.infer<typeof updateAttributeSchema>;

export const createAttributeValueSchema = z.object({ value: textoDeAtributo(120) });
export type CreateAttributeValueInput = z.infer<typeof createAttributeValueSchema>;

export const updateAttributeValueSchema = z.object({
  value: textoDeAtributo(120).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateAttributeValueInput = z.infer<typeof updateAttributeValueSchema>;
