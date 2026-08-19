import { z } from "zod";

/**
 * Primeira instalacao: cria a empresa e o primeiro owner.
 *
 * Aceito uma unica vez, enquanto nao existir nenhum usuario. E o unico caminho
 * possivel: um sistema recem-instalado nao tem ninguem autenticado para criar o
 * primeiro alguem.
 */
export const bootstrapSchema = z.object({
  company: z.object({
    legalName: z.string().min(1).max(300),
    tradeName: z.string().max(300).optional(),
    /** CNPJ ou CPF, apenas digitos - a validacao por digito verificador chega com o modulo de cadastros. */
    document: z
      .string()
      .regex(/^\d{11}$|^\d{14}$/, "informe CPF (11 digitos) ou CNPJ (14 digitos)"),
    baseCurrency: z.string().length(3).default("BRL"),
  }),
  owner: z.object({
    name: z.string().min(1).max(200),
    email: z.string().email().max(320),
    // Mesmo minimo do resto do sistema (SECURITY.md 2).
    password: z.string().min(12).max(1024),
  }),
  /** Nome da primeira filial. A operacao acontece na filial, nunca na empresa. */
  branchName: z.string().min(1).max(200).default("Matriz"),
});

export type BootstrapInput = z.infer<typeof bootstrapSchema>;
