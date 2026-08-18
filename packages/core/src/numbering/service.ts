import { and, eq, isNull, sql } from "drizzle-orm";
import type { Executor } from "../persistence/db.js";
import { documentSequences } from "./schema.js";

export interface NumberRequest {
  readonly companyId: string;
  readonly branchId?: string | undefined;
  /** Ex.: "sales_order", "invoice". */
  readonly series: string;
  readonly prefix?: string | undefined;
  readonly padding?: number | undefined;
}

export interface AllocatedNumber {
  readonly value: number;
  readonly formatted: string;
}

/**
 * Reserva o proximo numero de uma serie, SEM lacuna.
 *
 * Precisa da transacao do documento: o numero so existe se o documento existir.
 * Uma `SEQUENCE` do PostgreSQL nao faria isso - ela nao volta atras em rollback,
 * entao toda transacao abortada queimaria um numero. Numeracao fiscal com
 * lacuna e assunto com o fisco, nao detalhe estetico.
 *
 * O custo aceito e a serializacao: `FOR UPDATE` faz duas emissoes concorrentes
 * da MESMA serie esperarem uma pela outra. E o comportamento correto - numero
 * sequencial e, por definicao, um recurso serial - e series diferentes nao se
 * bloqueiam.
 */
export async function allocateNumber(
  tx: Executor,
  request: NumberRequest,
): Promise<AllocatedNumber> {
  const branchCondition =
    request.branchId === undefined
      ? isNull(documentSequences.branchId)
      : eq(documentSequences.branchId, request.branchId);

  const scope = and(
    eq(documentSequences.companyId, request.companyId),
    eq(documentSequences.series, request.series),
    branchCondition,
  );

  const [existing] = await tx.select().from(documentSequences).where(scope).for("update").limit(1);

  if (!existing) {
    // Primeira emissao da serie. `onConflictDoNothing` cobre a corrida em que
    // duas transacoes chegam juntas na criacao: a perdedora cai no retry
    // abaixo e encontra a linha da vencedora, ja travada.
    const inserted = await tx
      .insert(documentSequences)
      .values({
        companyId: request.companyId,
        branchId: request.branchId ?? null,
        series: request.series,
        lastNumber: 1,
        prefix: request.prefix ?? null,
        padding: request.padding ?? 6,
      })
      .onConflictDoNothing()
      .returning();

    const row = inserted[0];
    if (row) return format(1, row.prefix, row.padding);
    return allocateNumber(tx, request);
  }

  const next = Number(existing.lastNumber) + 1;
  await tx
    .update(documentSequences)
    .set({ lastNumber: next, updatedAt: sql`now()` })
    .where(eq(documentSequences.id, existing.id));

  return format(next, existing.prefix, existing.padding);
}

function format(value: number, prefix: string | null, padding: number): AllocatedNumber {
  const padded = String(value).padStart(Number(padding), "0");
  return { value, formatted: prefix ? `${prefix}${padded}` : padded };
}
