import { bigint, pgTable, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { idRef, instant, primaryId } from "../persistence/columns.js";

/**
 * Sequencia de numeracao de documento.
 *
 * NAO usa `SERIAL`/`IDENTITY` de proposito: uma sequence do PostgreSQL nao volta
 * atras em rollback, entao uma transacao abortada consome o numero e deixa
 * lacuna. Documento fiscal com lacuna e problema com o fisco, nao detalhe
 * estetico.
 *
 * Aqui o proximo numero e uma linha travada com `SELECT ... FOR UPDATE` dentro
 * da transacao do documento: se o documento nao efetivar, o numero tambem nao.
 * Isso serializa a emissao por serie, que e exatamente a garantia desejada.
 */
export const documentSequences = pgTable(
  "document_sequences",
  {
    id: primaryId(),
    companyId: idRef("company_id").notNull(),
    /** Nulo quando a serie e da empresa inteira, e nao de uma filial. */
    branchId: idRef("branch_id"),
    /** Ex.: "sales_order", "invoice", "nfe-55-1". */
    series: varchar("series", { length: 64 }).notNull(),
    lastNumber: bigint("last_number", { mode: "number" }).notNull().default(0),
    prefix: varchar("prefix", { length: 16 }),
    padding: bigint("padding", { mode: "number" }).notNull().default(6),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  // O indice real e criado em 0002_unique_nulls_not_distinct.sql com
  // NULLS NOT DISTINCT: branch_id NULL significa "serie da empresa inteira", e
  // sem isso o unique nao restringe nada nesse caso - duas emissoes
  // concorrentes criavam duas sequencias e repetiam o numero 1.
  (t) => [uniqueIndex("uq_sequence_scope").on(t.companyId, t.branchId, t.series)],
);
