import { z } from "zod";

/**
 * Configuracao validada na partida.
 *
 * O processo recusa subir com ambiente invalido, de proposito. Uma variavel
 * faltando que so aparece na primeira requisicao vira incidente no cliente; o
 * mesmo erro na partida e um log claro antes de qualquer trafego.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().positive().default(3001),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL e obrigatoria"),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "(raiz)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Configuracao de ambiente invalida:\n${issues}`);
  }
  return parsed.data;
}
