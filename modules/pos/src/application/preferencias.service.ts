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

/**
 * Ate quanto de diferenca fecha o caixa sem justificativa.
 *
 * Vem de fora porque e configuracao da empresa, e nao regra do produto: uma
 * padaria e uma concessionaria nao tem a mesma nocao de "diferenca relevante".
 * O padrao e ZERO - qualquer diferenca pede explicacao -, que e a escolha
 * segura: afrouxar e decisao de quem responde pelo caixa, e nao um valor que o
 * produto inventa.
 */
export const CHAVE_DA_TOLERANCIA = "pos.difference_tolerance";

@Injectable()
export class PreferenciasDoBalcaoService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** O id do parceiro configurado, sem conferir se ele ainda existe. */
  async consumidorPadrao(ator: Ator): Promise<string | null> {
    return this.ler(ator, CHAVE_DO_CONSUMIDOR);
  }

  private async ler(ator: Ator, chave: string): Promise<string | null> {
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
              eq(settings.key, chave),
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

  /** A tolerancia configurada, ou `"0"`. */
  async toleranciaDaDiferenca(ator: Ator): Promise<string> {
    const valor = await this.ler(ator, CHAVE_DA_TOLERANCIA);
    // `Number.parseFloat` sozinho aceitaria "sete" como `NaN` e o `>` seguinte
    // seria falso em silencio, liberando qualquer diferenca (CLAUDE.md).
    return valor && /^\d+(\.\d{1,6})?$/.test(valor) ? valor : "0";
  }

  async definirTolerancia(ator: Ator, valor: string): Promise<void> {
    await this.gravar(ator, CHAVE_DA_TOLERANCIA, valor);
  }

  /** `null` apaga a preferencia: a partir dai todo cupom identifica o cliente. */
  async definirConsumidorPadrao(ator: Ator, partnerId: string | null): Promise<void> {
    await this.gravar(ator, CHAVE_DO_CONSUMIDOR, partnerId);
  }

  private async gravar(ator: Ator, chave: string, valor: string | null): Promise<void> {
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
              eq(settings.key, chave),
            ),
          )
          .limit(1);

        if (existente) {
          await escopo.update(
            settings,
            { value: valor ?? "", updatedBy: ator.userId },
            eq(settings.id, existente.id),
          );
        } else if (valor) {
          await escopo.insertInto(settings, {
            id: uuidv7(),
            key: chave,
            value: valor,
            updatedBy: ator.userId,
          });
        }
      },
      ator.userId,
    );
  }
}
