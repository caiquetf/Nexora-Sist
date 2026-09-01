import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { recordAudit, withTenantTransaction, type Database } from "@nexora/core";
import { and, asc, eq } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { fiscalSeries } from "../schema/fiscal.js";
import type { Ator } from "./emissao.service.js";

export interface EntradaDeSerie {
  readonly branchId: string;
  readonly model: "55" | "65";
  readonly series: number;
  readonly environment: "1" | "2";
  readonly cancelWindowHours: number;
}

export interface MudancaNaSerie {
  readonly environment?: "1" | "2";
  readonly cancelWindowHours?: number;
  readonly isActive?: boolean;
}

/**
 * AS SERIES FISCAIS: o cadastro sem o qual nao existe emissao.
 *
 * Esta classe nasceu de uma conferencia de integridade que tentou emitir uma
 * nota e nao conseguiu: nao havia serie, e nao havia como criar uma. O modulo
 * tinha tela, permissao e rota de emissao - e a configuracao dele so era
 * possivel escrevendo no banco a mao, que nao e auditavel nem repetivel.
 *
 * O QUE NAO ENTRA AQUI, E POR QUE
 *
 * O proximo numero. Ele nao e coluna desta tabela de proposito: a numeracao
 * mora em `document_sequences` e e servida por `allocateNumber`, com trava de
 * linha e sem lacuna. Uma rota que "ajustasse o proximo numero" seria um botao
 * para criar buraco na numeracao fiscal - e o buraco so e aceito com
 * inutilizacao registrada junto a SEFAZ.
 *
 * A SERIE E O MODELO tambem nao se alteram depois de criados. Trocar a serie de
 * uma linha que ja emitiu notas faria os documentos antigos apontarem para uma
 * serie que nao e a deles, e a chave de acesso ja gravada passaria a discordar
 * do cadastro. Serie errada se DESATIVA e cria-se outra.
 */
@Injectable()
export class SeriesService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async listar(companyId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) =>
      tx
        .select()
        .from(fiscalSeries)
        .where(eq(fiscalSeries.companyId, companyId))
        .orderBy(asc(fiscalSeries.model), asc(fiscalSeries.series)),
    );
  }

  /**
   * Cria a serie.
   *
   * O ambiente entra aqui e nasce em HOMOLOGACAO por padrao (`2`), decisao do
   * schema que esta rota respeita: uma serie que nascesse em producao emitiria
   * nota com valor fiscal no primeiro teste de quem esta configurando o sistema.
   */
  async criar(ator: Ator, entrada: EntradaDeSerie) {
    const id = uuidv7();
    try {
      return await withTenantTransaction(
        this.db,
        ator.companyId,
        async (tx) => {
          const [criada] = await tx
            .insert(fiscalSeries)
            .values({
              id,
              companyId: ator.companyId,
              branchId: entrada.branchId,
              model: entrada.model,
              series: entrada.series,
              environment: entrada.environment,
              cancelWindowHours: entrada.cancelWindowHours,
              isActive: true,
              createdBy: ator.userId,
              updatedBy: ator.userId,
            })
            .returning();

          await recordAudit(tx, {
            companyId: ator.companyId,
            userId: ator.userId,
            action: "fiscal.series.create",
            entityType: "fiscal_series",
            entityId: id,
            after: {
              model: entrada.model,
              series: entrada.series,
              environment: entrada.environment,
            },
            ipAddress: ator.ipAddress,
          });
          return criada!;
        },
        ator.userId,
      );
    } catch (erro) {
      throw traduzirConflito(erro, entrada);
    }
  }

  /**
   * Atualiza o que PODE mudar depois de a serie existir.
   *
   * Tres campos, e a lista curta e o ponto: ambiente, prazo de cancelamento e
   * ligado/desligado. Modelo e numero da serie ficam de fora (ver o cabecalho
   * da classe).
   *
   * A troca de ambiente NAO reescreve a historia: cada documento grava o
   * ambiente em que foi emitido, entao as notas de homologacao continuam sem
   * valor fiscal e a tela continua dizendo isso. Sem essa coluna no documento,
   * virar a chave para producao transformaria retroativamente todo teste em
   * nota - o que e exatamente o defeito que a coluna existe para impedir.
   */
  async atualizar(ator: Ator, id: string, mudanca: MudancaNaSerie) {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [antes] = await tx
          .select()
          .from(fiscalSeries)
          .where(and(eq(fiscalSeries.companyId, ator.companyId), eq(fiscalSeries.id, id)))
          .limit(1);
        if (!antes) throw new NotFoundException("Série fiscal não encontrada nesta empresa.");

        const [depois] = await tx
          .update(fiscalSeries)
          .set({
            ...(mudanca.environment !== undefined ? { environment: mudanca.environment } : {}),
            ...(mudanca.cancelWindowHours !== undefined
              ? { cancelWindowHours: mudanca.cancelWindowHours }
              : {}),
            ...(mudanca.isActive !== undefined ? { isActive: mudanca.isActive } : {}),
            updatedBy: ator.userId,
          })
          .where(and(eq(fiscalSeries.companyId, ator.companyId), eq(fiscalSeries.id, id)))
          .returning();

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "fiscal.series.update",
          entityType: "fiscal_series",
          entityId: id,
          // O ambiente entra no antes/depois porque virar para producao e a
          // mudanca mais consequente que esta rota permite.
          before: { environment: antes.environment, isActive: antes.isActive },
          after: { environment: depois!.environment, isActive: depois!.isActive },
          ipAddress: ator.ipAddress,
        });
        return depois!;
      },
      ator.userId,
    );
  }
}

/**
 * A colisao dita em portugues.
 *
 * Sem isto, cadastrar a mesma serie duas vezes devolve 500 com o nome do indice
 * - que nao diz o que a pessoa fez nem o que fazer. E a colisao aqui e
 * informacao util: ja existe aquela serie naquela filial, e o caminho e usar a
 * que existe.
 */
function traduzirConflito(erro: unknown, entrada: EntradaDeSerie): unknown {
  if (codigoDoPostgres(erro) === "23505") {
    return new ConflictException(
      `A série ${entrada.series} do modelo ${entrada.model} já existe nesta filial. ` +
        "Use a que existe, ou desative-a antes de criar outra — duas séries iguais " +
        "disputariam a mesma numeração.",
    );
  }
  return erro;
}

/**
 * O SQLSTATE, procurado na CADEIA de causas.
 *
 * O drizzle embrulha o erro do driver, e o codigo fica na causa. Ler
 * `erro.code` direto devolve `undefined` sempre, e a traducao nunca acontece.
 */
function codigoDoPostgres(erro: unknown): string | undefined {
  let atual: unknown = erro;
  for (let salto = 0; salto < 5 && atual; salto += 1) {
    const codigo = (atual as { code?: unknown }).code;
    if (typeof codigo === "string") return codigo;
    atual = (atual as { cause?: unknown }).cause;
  }
  return undefined;
}
