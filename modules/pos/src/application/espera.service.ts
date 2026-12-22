import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { withTenantTransaction, type Database, type Executor } from "@nexora/core";
import { and, asc, eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { heldSales, terminals, type ItemEmEspera } from "../schema/pos.js";
import type { Ator } from "./caixa.service.js";

export interface VendaEmEspera {
  readonly id: string;
  readonly terminalId: string;
  readonly label: string | null;
  readonly customerId: string | null;
  readonly customerName: string | null;
  readonly items: readonly ItemEmEspera[];
  readonly createdAt: Date;
  readonly createdBy: string | null;
}

/**
 * As vendas em espera de um caixa.
 *
 * Rascunho de tela, e nao documento: nada aqui toca estoque, numeracao,
 * pagamento ou conferencia. Por isso nao exige turno aberto para LISTAR - quem
 * abre o turno seguinte precisa ver o que ficou -, mas exige terminal desta
 * empresa e nao apagado para guardar.
 */
@Injectable()
export class EsperaService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async listar(ator: Ator, terminalId: string): Promise<readonly VendaEmEspera[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.exigirTerminal(tx, ator, terminalId);
        const linhas = await tx
          .select()
          .from(heldSales)
          .where(and(eq(heldSales.companyId, ator.companyId), eq(heldSales.terminalId, terminalId)))
          // A mais antiga primeiro: e o cliente que esta esperando ha mais tempo.
          .orderBy(asc(heldSales.createdAt), asc(heldSales.id));
        return linhas.map(paraResposta);
      },
      ator.userId,
    );
  }

  async guardar(
    ator: Ator,
    terminalId: string,
    entrada: {
      readonly label?: string | undefined;
      readonly customerId?: string | undefined;
      readonly customerName?: string | undefined;
      readonly items: readonly ItemEmEspera[];
    },
  ): Promise<VendaEmEspera> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.exigirTerminal(tx, ator, terminalId);
        const [linha] = await tx
          .insert(heldSales)
          .values({
            id: uuidv7(),
            companyId: ator.companyId,
            terminalId,
            label: entrada.label || null,
            customerId: entrada.customerId ?? null,
            // O nome so faz sentido junto do cliente: sozinho, seria um rotulo
            // que parece cadastro e nao e.
            customerName: entrada.customerId ? (entrada.customerName ?? null) : null,
            items: entrada.items.map((i) => ({ codigo: i.codigo, quantity: i.quantity })),
            createdBy: ator.userId,
            updatedBy: ator.userId,
          })
          .returning();
        return paraResposta(linha!);
      },
      ator.userId,
    );
  }

  /**
   * Retomar: devolve a venda e a apaga, na mesma transacao.
   *
   * `DELETE ... RETURNING`, e nao uma leitura seguida de uma exclusao: dois
   * caixas (ou dois cliques) retomando a mesma venda leriam os dois a linha e
   * os dois a levariam para a tela - o cliente pagaria em dobro. Com a exclusao
   * devolvendo a linha, so um dos dois a recebe; o outro ouve "nao encontrada".
   */
  async retomar(ator: Ator, id: string): Promise<VendaEmEspera> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [linha] = await tx
          .delete(heldSales)
          .where(and(eq(heldSales.companyId, ator.companyId), eq(heldSales.id, id)))
          .returning();
        if (!linha) {
          throw new NotFoundException(
            "Esta venda em espera não existe mais: talvez outro caixa já a tenha retomado.",
          );
        }
        return paraResposta(linha);
      },
      ator.userId,
    );
  }

  private async exigirTerminal(tx: Executor, ator: Ator, terminalId: string): Promise<void> {
    const [terminal] = await tx
      .select({ id: terminals.id })
      .from(terminals)
      .where(
        and(
          eq(terminals.companyId, ator.companyId),
          eq(terminals.id, terminalId),
          sql`${terminals.deletedAt} IS NULL`,
        ),
      )
      .limit(1);
    if (!terminal) throw new NotFoundException("Terminal não encontrado nesta empresa.");
  }
}

function paraResposta(linha: typeof heldSales.$inferSelect): VendaEmEspera {
  return {
    id: linha.id,
    terminalId: linha.terminalId,
    label: linha.label,
    customerId: linha.customerId,
    customerName: linha.customerName,
    items: linha.items,
    createdAt: linha.createdAt,
    createdBy: linha.createdBy,
  };
}
