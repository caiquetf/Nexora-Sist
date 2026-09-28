import { and, eq, type SQL } from "drizzle-orm";
import type { PgColumn, PgTableWithColumns, TableConfig } from "drizzle-orm/pg-core";
import type { Executor } from "./db.js";

/**
 * Uma tabela pertencente a uma empresa.
 *
 * O tipo exige a coluna `companyId`. Passar para o `ScopedDb` uma tabela que
 * nao tem escopo de empresa e erro de compilacao, nao descoberta em producao.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TenantTable = PgTableWithColumns<TableConfig & { columns: any }> & {
  companyId: PgColumn;
};

/** Quem esta pedindo, por qual empresa e a partir de qual filial. */
export interface TenantScope {
  readonly companyId: string;
  readonly branchId?: string;
  readonly userId: string;
}

/**
 * Acesso ao banco com o escopo da empresa embutido.
 *
 * Este e o unico caminho pelo qual um repositorio le dado de negocio. A razao e
 * simples: filtrar por empresa em cada caso de uso significa que basta UM
 * esquecimento, em UM lugar, para uma empresa enxergar dado de outra - e esse e
 * o defeito mais caro que um ERP multiempresa pode ter, porque some no meio de
 * milhares de consultas corretas.
 *
 * Aqui o filtro nao e disciplina, e o unico caminho: `where` recebe a condicao
 * ADICIONAL do chamador e a combina com o escopo, que nao pode ser removido nem
 * sobrescrito.
 */
export class ScopedDb {
  constructor(
    private readonly executor: Executor,
    readonly scope: TenantScope,
  ) {}

  /** A condicao de escopo desta empresa para a tabela dada. */
  scopeOf(table: TenantTable): SQL {
    return eq(table.companyId, this.scope.companyId);
  }

  /** Escopo combinado com a condicao do chamador. */
  where(table: TenantTable, condition?: SQL): SQL {
    const scoped = this.scopeOf(table);
    return condition ? (and(scoped, condition) as SQL) : scoped;
  }

  /**
   * `SELECT * FROM <table> WHERE company_id = <escopo> AND <condicao>`.
   *
   * O retorno vem com a linha frouxamente tipada, e nao ha como apertar isso
   * daqui: o `.from()` do Drizzle passa a tabela por um tipo condicional que
   * nao resolve para um generico, e `TenantTable` precisa ser generico para
   * aceitar a tabela de qualquer modulo. Quem chama estreita com
   * `typeof <tabela>.$inferSelect` - uma vez, no repositorio, e nao por
   * consulta.
   */
  selectFrom(table: TenantTable, condition?: SQL) {
    return this.executor.select().from(table).where(this.where(table, condition));
  }

  /** Insercao com `company_id` carimbado pelo escopo, nunca pelo chamador. */
  insertInto<V extends Record<string, unknown>>(table: TenantTable, values: V) {
    return this.executor.insert(table).values({ ...values, companyId: this.scope.companyId });
  }

  /**
   * Varias linhas numa instrucao so, cada uma com `company_id` carimbado.
   *
   * Existe porque os itens de um documento - ate quinhentos - eram gravados um
   * por vez, dentro da transacao que segura a trava da numeracao: quinhentas
   * idas ao banco com a serie inteira daquela filial esperando. O carimbo e o
   * mesmo de `insertInto`, linha a linha, e nao um valor do chamador.
   *
   * Lista vazia nao vai ao banco: `VALUES` sem linha e erro de sintaxe, e
   * "nada a gravar" nao e erro.
   */
  async insertManyInto<V extends Record<string, unknown>>(
    table: TenantTable,
    rows: readonly V[],
  ): Promise<void> {
    if (rows.length === 0) return;
    await this.executor
      .insert(table)
      .values(rows.map((values) => ({ ...values, companyId: this.scope.companyId })));
  }

  /** Atualizacao restrita ao escopo. */
  update<V extends Record<string, unknown>>(table: TenantTable, values: V, condition?: SQL) {
    return this.executor.update(table).set(values).where(this.where(table, condition));
  }

  /** O executor cru, para consulta que este envelope nao cobre.
   *
   *  Nomeado assim de proposito: aparece na revisao e no grep. Quem usa assume
   *  a responsabilidade de escrever o filtro de empresa a mao. */
  get unscopedExecutor(): Executor {
    return this.executor;
  }
}
