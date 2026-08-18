import { numeric, timestamp, uuid } from "drizzle-orm/pg-core";
import { uuidv7 } from "uuidv7";

/**
 * Convencoes de coluna do NEXORA (ARCHITECTURE.md 5.2).
 *
 * Existem como helpers, e nao como texto num documento, para que a convencao
 * seja o caminho mais curto: escrever a tabela certa deve ser mais facil do que
 * escrever a errada.
 */

/**
 * Chave primaria: UUID v7.
 *
 * Ordenavel no tempo, entao o indice da PK nao fragmenta como um v4 aleatorio,
 * e continua nao revelando volume de negocio como um serial faria - um
 * concorrente que veja o pedido numero 312 sabe quantos pedidos existem.
 */
export const primaryId = () =>
  uuid("id")
    .primaryKey()
    .$defaultFn(() => uuidv7());

/** Referencia a outra entidade, no mesmo formato da PK. */
export const idRef = (name: string) => uuid(name);

/**
 * Valor monetario.
 *
 * `NUMERIC(18,6)` guarda decimal exato, e o driver o devolve como string - que
 * e exatamente o que `@nexora/core/money` consome. Nenhum valor monetario passa
 * por `double precision` em lugar nenhum do sistema.
 *
 * 6 casas cobrem o teto de taxa de qualquer moeda (2 da moeda + 4 de folga) e
 * as moedas de 3 e 4 casas da ISO 4217.
 */
export const money = (name: string) => numeric(name, { precision: 18, scale: 6 });

/**
 * TAXA: preco unitario ou fator de conversao.
 *
 * Mais casas que um valor porque uma taxa e uma razao, nao um montante: precisa
 * de precisao suficiente para que `taxa * quantidade` reconcilie com um total
 * arredondado quando a quantidade e fracionaria - o caso de produto vendido por
 * peso ou volume. Ver `rateDecimals` em money/currency.ts.
 */
export const rate = (name: string) => numeric(name, { precision: 18, scale: 10 });

/** Quantidade: mesma precisao do valor, porque produto vendido por peso e fracionario. */
export const quantity = (name: string) => numeric(name, { precision: 18, scale: 6 });

/** Instante. Sempre UTC no banco; a conversao para o fuso do usuario e na borda. */
export const instant = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** Colunas de auditoria presentes em toda tabela de negocio. */
export const auditColumns = {
  createdAt: instant("created_at").notNull().defaultNow(),
  updatedAt: instant("updated_at").notNull().defaultNow(),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
};

/** Exclusao logica. Cadastro usa; movimento nunca (movimento se estorna). */
export const softDelete = { deletedAt: instant("deleted_at") };
