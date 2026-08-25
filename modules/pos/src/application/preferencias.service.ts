import { Inject, Injectable } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { ScopedDb, settings, withTenantTransaction, type Database } from "@nexora/core";
import { and, eq, isNull } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import type { Ator } from "./caixa.service.js";

/**
 * O consumidor padrao do balcao.
 *
 * Toda venda tem cliente - e regra de Vendas, e nao se contorna aqui. No balcao
 * quase ninguem se identifica, e exigir a escolha em cada cupom faria o
 * operador criar "Consumidor 2", "consumidor final", "CF" ao longo dos meses -
 * o cadastro duplicado que depois vira trabalho de gente para limpar.
 *
 * Fica nas `settings` do kernel, por empresa, pelo mesmo motivo que as contas
 * padrao do Financeiro: e uma linha de chave e valor, e uma tabela nova para
 * ela duplicaria o que o kernel ja tem.
 *
 * A ausencia NAO e erro: significa "aqui todo cupom identifica o cliente". A
 * venda entao EXIGE o cliente, e diz isso.
 */
export const CHAVE_DO_CONSUMIDOR = "pos.default_customer";

@Injectable()
export class PreferenciasDoBalcaoService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** O id do parceiro configurado, sem conferir se ele ainda existe. */
  async consumidorPadrao(ator: Ator): Promise<string | null> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [linha] = await tx
          .select({ value: settings.value })
          .from(settings)
          // `branch_id IS NULL AND user_id IS NULL` sempre: `settings` e unica
          // por (chave, empresa, filial, usuario), e sem esse filtro uma
          // preferencia pessoal de alguem passaria a valer como a da empresa.
          .where(
            and(
              eq(settings.companyId, ator.companyId),
              isNull(settings.branchId),
              isNull(settings.userId),
              eq(settings.key, CHAVE_DO_CONSUMIDOR),
            ),
          )
          .limit(1);
        // Vazio e "sem preferencia": apagar grava string vazia - `settings`
        // nao tem valor nulo -, e devolver `""` faria a venda tentar usar um
        // cliente de id vazio.
        const valor = linha?.value?.trim();
        return valor ? valor : null;
      },
      ator.userId,
    );
  }

  /** `null` apaga a preferencia: a partir dai todo cupom identifica o cliente. */
  async definirConsumidorPadrao(ator: Ator, partnerId: string | null): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [existente] = await tx
          .select({ id: settings.id })
          .from(settings)
          .where(
            and(
              eq(settings.companyId, ator.companyId),
              isNull(settings.branchId),
              isNull(settings.userId),
              eq(settings.key, CHAVE_DO_CONSUMIDOR),
            ),
          )
          .limit(1);

        if (existente) {
          await escopo.update(
            settings,
            { value: partnerId ?? "", updatedBy: ator.userId },
            eq(settings.id, existente.id),
          );
        } else if (partnerId) {
          await escopo.insertInto(settings, {
            id: uuidv7(),
            key: CHAVE_DO_CONSUMIDOR,
            value: partnerId,
            updatedBy: ator.userId,
          });
        }
      },
      ator.userId,
    );
  }
}
