import { z } from "zod";

/** Estado de uma dependencia externa verificada pelo health check. */
export const dependencyHealthSchema = z.object({
  name: z.string(),
  status: z.enum(["up", "down"]),
  /** Latencia da verificacao em milissegundos. Ausente quando a checagem falhou. */
  latencyMs: z.number().nonnegative().optional(),
});
export type DependencyHealth = z.infer<typeof dependencyHealthSchema>;

export const healthResponseSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  version: z.string(),
  /** ISO 8601, sempre UTC (ARCHITECTURE.md 5.2). */
  timestamp: z.string(),
  dependencies: z.array(dependencyHealthSchema),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
