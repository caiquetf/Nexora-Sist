import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  // Cada dominio do kernel e dono do proprio schema. Modulo de negocio traz o
  // seu (MODULE_SYSTEM.md 7); nenhuma tabela de modulo entra aqui.
  schema: [
    "./src/tenancy/schema.ts",
    "./src/identity/schema.ts",
    "./src/audit/schema.ts",
    "./src/numbering/schema.ts",
  ],
  out: "../../database/migrations",
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
});
