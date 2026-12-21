import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { ScopedDb, recordAudit, withTenantTransaction, type Database } from "@nexora/core";
import { sql } from "drizzle-orm";
import { PACOTES, pacotePorId } from "../domain/pacotes.js";
import { attributes, categories } from "../schema/products.js";
import { AttributesService } from "./attributes.service.js";
import type { Ator } from "./partners.service.js";

export interface ResultadoDoPacote {
  readonly categoriesCreated: number;
  readonly attributesCreated: number;
  readonly valuesCreated: number;
}

/**
 * Aplica um pacote de segmento (ver `domain/pacotes.ts`).
 *
 * Tudo numa transacao: metade de um pacote aplicado seria uma loja com
 * "Tamanho" e sem "Santo", e a pessoa nao saberia que faltou algo.
 *
 * Cada insercao e `ON CONFLICT DO NOTHING` contra os indices unicos sem caixa
 * - e nao "le e depois grava" -, para que dois cliques no botao, ou rodar de
 * novo um mes depois, nao dupliquem nada (CLAUDE.md, defeito 5).
 */
@Injectable()
export class PacotesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly atributos: AttributesService,
  ) {}

  list() {
    return PACOTES.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      categories: p.categories.length,
      attributes: p.attributes.map((a) => a.name),
    }));
  }

  async apply(ator: Ator, id: string): Promise<ResultadoDoPacote> {
    const pacote = pacotePorId(id);
    if (!pacote) throw new NotFoundException("Pacote de segmento não encontrado.");

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });

        let categoriesCreated = 0;
        for (const nome of pacote.categories) {
          const linhas = await escopo
            .insertInto(categories, { name: nome, createdBy: ator.userId })
            .onConflictDoNothing()
            .returning({ id: categories.id });
          categoriesCreated += linhas.length;
        }

        let attributesCreated = 0;
        let valuesCreated = 0;
        for (const [posicao, atributo] of pacote.attributes.entries()) {
          const criados = await escopo
            .insertInto(attributes, {
              name: atributo.name,
              position: posicao,
              createdBy: ator.userId,
            })
            .onConflictDoNothing()
            .returning({ id: attributes.id });
          attributesCreated += criados.length;

          // O atributo que ja existia - talvez renomeado so na caixa - recebe
          // os valores que faltam, e o que a loja desativou continua desativado.
          const { rows } = await tx.execute<{ id: string }>(sql`
            SELECT id FROM registry_attributes
             WHERE company_id = ${ator.companyId} AND lower(name) = lower(${atributo.name})
          `);
          valuesCreated += await this.atributos.acrescentarValores(
            tx,
            ator,
            rows[0]!.id,
            atributo.values,
          );
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.segment_pack.apply",
          entityType: "registry_segment_pack",
          after: { pack: pacote.id, categoriesCreated, attributesCreated, valuesCreated },
        });

        return { categoriesCreated, attributesCreated, valuesCreated };
      },
      ator.userId,
    );
  }
}
