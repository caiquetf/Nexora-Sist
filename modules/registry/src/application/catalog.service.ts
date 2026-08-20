import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { ScopedDb, recordAudit, withTenantTransaction, type Database } from "@nexora/core";
import { and, asc, eq, sql } from "drizzle-orm";
import type {
  CreateCategoryInput,
  CreateUnitInput,
  UpdateCategoryInput,
  UpdateUnitInput,
} from "../api/products.dto.js";
import { categories, units } from "../schema/products.js";
import { violouUnicidade } from "./erros.js";
import type { Ator } from "./partners.service.js";

/**
 * Categorias e unidades.
 *
 * Os dois cadastros de apoio do produto, juntos porque sao a mesma conversa na
 * tela - "como eu organizo" e "como eu meco" - e porque nenhum dos dois tem
 * volume: uma loja tem dezenas de categorias e uma duzia de unidades, nao
 * milhares.
 */

export interface CategoriaNaArvore {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly path: string;
  readonly depth: number;
  readonly isActive: boolean;
  readonly productCount: number;
}

export interface UnidadeResumo {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly decimals: number;
  readonly isActive: boolean;
}

@Injectable()
export class CatalogService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * A arvore inteira, de uma vez.
   *
   * Sem paginacao e sem carregar por nivel: a arvore de categorias de uma loja
   * cabe folgada numa resposta, e carregar por nivel obrigaria uma ida ao
   * servidor por clique - numa rede de loja, cada uma dessas e meio segundo.
   *
   * A contagem de produtos vem junto porque e a pergunta seguinte de quem olha
   * a arvore: "posso apagar esta categoria?".
   */
  async categoryTree(ator: Ator): Promise<CategoriaNaArvore[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const { rows } = await tx.execute<{
          id: string;
          name: string;
          parent_id: string | null;
          path: string;
          depth: number;
          is_active: boolean;
          product_count: string;
        }>(sql`
          SELECT c.id, c.name, c.parent_id, c.path, c.depth, c.is_active,
                 (
                   -- Produtos da SUBARVORE, e nao so os presos diretamente
                   -- nesta categoria: quem olha "Bebidas" quer saber quantos
                   -- itens ha embaixo dela inteira.
                   SELECT count(*)
                   FROM registry_products p
                   JOIN registry_categories d ON d.id = p.category_id
                   WHERE p.deleted_at IS NULL AND d.path LIKE c.path || '%'
                 )::text AS product_count
          FROM registry_categories c
          ORDER BY c.path
        `);

        return rows.map((r) => ({
          id: r.id,
          name: r.name,
          parentId: r.parent_id,
          path: r.path,
          depth: Number(r.depth),
          isActive: r.is_active,
          productCount: Number(r.product_count),
        }));
      },
      ator.userId,
    );
  }

  async createCategory(ator: Ator, entrada: CreateCategoryInput): Promise<CategoriaNaArvore> {
    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        if (entrada.parentId) await this.exigirCategoria(escopo, entrada.parentId);

        const [criada] = await escopo
          .insertInto(categories, {
            name: entrada.name,
            parentId: entrada.parentId ?? null,
            isActive: entrada.isActive,
            createdBy: ator.userId,
          })
          .returning({ id: categories.id });

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.category.create",
          entityType: "registry_category",
          entityId: criada!.id,
          after: { name: entrada.name, parentId: entrada.parentId ?? null },
        });
        return criada!.id;
      },
      ator.userId,
    ).catch(traduzirConflito("Já existe uma categoria com este nome no mesmo nível."));

    const arvore = await this.categoryTree(ator);
    return arvore.find((c) => c.id === id)!;
  }

  async updateCategory(
    ator: Ator,
    id: string,
    entrada: UpdateCategoryInput,
  ): Promise<CategoriaNaArvore> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const antes = await this.exigirCategoria(escopo, id);

        if (entrada.parentId !== undefined && entrada.parentId !== null) {
          if (entrada.parentId === id) {
            throw new BadRequestException("Uma categoria não pode ser pai dela mesma.");
          }
          const novoPai = await this.exigirCategoria(escopo, entrada.parentId);
          // O gatilho do banco tambem recusa; aqui a mensagem e melhor, e chega
          // antes de a tela ter feito a pessoa arrastar a arvore inteira.
          if (novoPai.path.includes(`/${id}/`)) {
            throw new BadRequestException(
              "Essa categoria está dentro da que você quer mover: o movimento criaria um ciclo.",
            );
          }
        }

        await escopo.update(
          categories,
          {
            ...(entrada.name !== undefined ? { name: entrada.name } : {}),
            ...(entrada.parentId !== undefined ? { parentId: entrada.parentId } : {}),
            ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
          },
          eq(categories.id, id),
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.category.update",
          entityType: "registry_category",
          entityId: id,
          before: { name: antes.name, parentId: antes.parentId },
          after: { name: entrada.name ?? antes.name, parentId: entrada.parentId ?? antes.parentId },
        });
      },
      ator.userId,
    ).catch(traduzirConflito("Já existe uma categoria com este nome no mesmo nível."));

    const arvore = await this.categoryTree(ator);
    return arvore.find((c) => c.id === id)!;
  }

  /**
   * Apagar categoria e DE VERDADE, e por isso e condicionado.
   *
   * Categoria nao e movimento nem cadastro referenciado por historico: e uma
   * gaveta. Apagar uma gaveta vazia nao perde nada; apagar uma com produto
   * dentro deixaria os produtos apontando para o nada. Entao recusa, e diz
   * quantos ha - a acao seguinte de quem le e mover os produtos, nao insistir.
   */
  async deleteCategory(ator: Ator, id: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const antes = await this.exigirCategoria(escopo, id);

        const { rows: filhas } = await tx.execute<{ n: string }>(sql`
          SELECT count(*)::text AS n FROM registry_categories WHERE parent_id = ${id}
        `);
        if (Number(filhas[0]?.n ?? "0") > 0) {
          throw new ConflictException(
            "Esta categoria tem subcategorias. Mova ou apague as subcategorias antes.",
          );
        }

        const { rows: usos } = await tx.execute<{ n: string }>(sql`
          SELECT count(*)::text AS n FROM registry_products
          WHERE category_id = ${id} AND deleted_at IS NULL
        `);
        const quantos = Number(usos[0]?.n ?? "0");
        if (quantos > 0) {
          throw new ConflictException(
            `${quantos} produto(s) usam esta categoria. Mova-os para outra antes de apagar.`,
          );
        }

        await tx
          .delete(categories)
          .where(and(eq(categories.companyId, ator.companyId), eq(categories.id, id)));

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.category.delete",
          entityType: "registry_category",
          entityId: id,
          before: { name: antes.name },
        });
      },
      ator.userId,
    );
  }

  async listUnits(ator: Ator): Promise<UnidadeResumo[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const linhas = await escopo.selectFrom(units).orderBy(asc(units.code));
        return (linhas as (typeof units.$inferSelect)[]).map((u) => ({
          id: u.id,
          code: u.code,
          name: u.name,
          decimals: u.decimals,
          isActive: u.isActive,
        }));
      },
      ator.userId,
    );
  }

  async createUnit(ator: Ator, entrada: CreateUnitInput): Promise<UnidadeResumo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [criada] = await escopo
          .insertInto(units, {
            code: entrada.code,
            name: entrada.name,
            decimals: entrada.decimals,
            isActive: entrada.isActive,
            createdBy: ator.userId,
          })
          .returning();

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.unit.create",
          entityType: "registry_unit",
          entityId: criada!.id,
          after: { code: entrada.code, name: entrada.name },
        });

        const u = criada as typeof units.$inferSelect;
        return { id: u.id, code: u.code, name: u.name, decimals: u.decimals, isActive: u.isActive };
      },
      ator.userId,
    ).catch(traduzirConflito("Já existe uma unidade com este código nesta empresa."));
  }

  async updateUnit(ator: Ator, id: string, entrada: UpdateUnitInput): Promise<UnidadeResumo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [antes] = await escopo.selectFrom(units, eq(units.id, id)).limit(1);
        if (!antes) throw new NotFoundException("Unidade não encontrada nesta empresa.");

        await escopo.update(
          units,
          {
            ...(entrada.code !== undefined ? { code: entrada.code } : {}),
            ...(entrada.name !== undefined ? { name: entrada.name } : {}),
            ...(entrada.decimals !== undefined ? { decimals: entrada.decimals } : {}),
            ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
          },
          eq(units.id, id),
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.unit.update",
          entityType: "registry_unit",
          entityId: id,
        });

        const [depois] = await escopo.selectFrom(units, eq(units.id, id)).limit(1);
        const u = depois as typeof units.$inferSelect;
        return { id: u.id, code: u.code, name: u.name, decimals: u.decimals, isActive: u.isActive };
      },
      ator.userId,
    ).catch(traduzirConflito("Já existe uma unidade com este código nesta empresa."));
  }

  private async exigirCategoria(
    escopo: ScopedDb,
    id: string,
  ): Promise<typeof categories.$inferSelect> {
    const [linha] = await escopo.selectFrom(categories, eq(categories.id, id)).limit(1);
    if (!linha) throw new NotFoundException("Categoria não encontrada nesta empresa.");
    return linha as typeof categories.$inferSelect;
  }
}

/**
 * Violacao de indice unico com a mensagem que o operador entende.
 *
 * O indice e quem garante sob concorrencia; conferir antes seria uma corrida
 * perdida. Mas o erro do driver - `duplicate key value violates unique
 * constraint` - nao diz nada a quem esta cadastrando.
 *
 * A causa e procurada na CADEIA: o Drizzle embrulha a falha numa mensagem
 * sobre a consulta e guarda o erro real em `cause`. Olhando so o embrulho, a
 * violacao virava 500.
 */
function traduzirConflito(mensagem: string) {
  return (erro: unknown): never => {
    if (violouUnicidade(erro)) throw new ConflictException(mensagem);
    throw erro;
  };
}
