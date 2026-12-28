import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { motivoDoBanco, withTenantTransaction, type Database, type Executor } from "@nexora/core";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type {
  AlterarItemDaFilaInput,
  IncluirNaFilaInput,
  LimparFilaInput,
} from "../api/etiquetas.dto.js";
import {
  attributeValues,
  attributes,
  labelQueue,
  productAttributes,
  products,
} from "../schema/products.js";
import { violou } from "./erros.js";
import type { Ator } from "./partners.service.js";

export type ModeloDaEtiqueta = "produto" | "roupa";

export interface ItemDaFila {
  readonly id: string;
  readonly productId: string;
  readonly sku: string;
  readonly barcode: string | null;
  readonly name: string;
  /** O nome abreviado da etiqueta, ou o nome do produto. */
  readonly labelName: string;
  readonly salePrice: string | null;
  /** O valor do atributo "Tamanho", que a etiqueta de roupa mostra. */
  readonly size: string | null;
  readonly quantity: number;
  readonly model: ModeloDaEtiqueta;
}

/**
 * A fila de etiquetas da empresa.
 *
 * Fila de trabalho, e nao historico: sai dela o que foi impresso, quando quem
 * imprimiu manda limpar. Por isso sem auditoria - quem mandou etiquetas para
 * a fila nao muda preco, estoque nem nada que precise de explicacao depois.
 */
@Injectable()
export class EtiquetasService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async listar(ator: Ator): Promise<ItemDaFila[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) => this.lerFila(tx, ator.companyId),
      ator.userId,
    );
  }

  /**
   * Manda produtos para a fila. O mesmo produto no mesmo modelo SOMA: a
   * segunda nota com o mesmo terco pede mais etiquetas do terco, e nao uma
   * segunda linha que alguem vai apagar achando que e repetida.
   */
  async incluir(ator: Ator, entrada: IncluirNaFilaInput): Promise<ItemDaFila[]> {
    try {
      return await withTenantTransaction(
        this.db,
        ator.companyId,
        async (tx) => {
          const ids = [...new Set(entrada.items.map((i) => i.productId))];
          const existentes = await tx
            .select({ id: products.id, labelModel: products.labelModel })
            .from(products)
            .where(
              and(
                eq(products.companyId, ator.companyId),
                inArray(products.id, ids),
                isNull(products.deletedAt),
              ),
            );
          if (existentes.length !== ids.length) {
            throw new NotFoundException("Produto não encontrado nesta empresa.");
          }
          const tipoDe = new Map(existentes.map((p) => [p.id, p.labelModel]));
          for (const item of entrada.items) {
            const model =
              item.model ?? (tipoDe.get(item.productId) === "roupa" ? "roupa" : "produto");
            await tx
              .insert(labelQueue)
              .values({
                companyId: ator.companyId,
                productId: item.productId,
                quantity: item.quantity,
                model,
                createdBy: ator.userId,
              })
              .onConflictDoUpdate({
                target: [labelQueue.companyId, labelQueue.productId, labelQueue.model],
                set: {
                  quantity: sql`${labelQueue.quantity} + excluded.quantity`,
                  updatedBy: ator.userId,
                },
              });
          }
          return this.lerFila(tx, ator.companyId);
        },
        ator.userId,
      );
    } catch (erro) {
      throw traduzir(erro);
    }
  }

  async alterar(ator: Ator, id: string, entrada: AlterarItemDaFilaInput): Promise<ItemDaFila[]> {
    try {
      return await withTenantTransaction(
        this.db,
        ator.companyId,
        async (tx) => {
          const alteradas = await tx
            .update(labelQueue)
            .set({ ...entrada, updatedBy: ator.userId })
            .where(and(eq(labelQueue.companyId, ator.companyId), eq(labelQueue.id, id)))
            .returning({ id: labelQueue.id });
          if (alteradas.length === 0) throw new NotFoundException("Item não está na fila.");
          return this.lerFila(tx, ator.companyId);
        },
        ator.userId,
      );
    } catch (erro) {
      throw traduzir(erro);
    }
  }

  async remover(ator: Ator, id: string): Promise<ItemDaFila[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await tx
          .delete(labelQueue)
          .where(and(eq(labelQueue.companyId, ator.companyId), eq(labelQueue.id, id)));
        return this.lerFila(tx, ator.companyId);
      },
      ator.userId,
    );
  }

  /** Toda a fila, ou so um tipo: o que acabou de sair na impressora. */
  async limpar(ator: Ator, filtro: LimparFilaInput = {}): Promise<ItemDaFila[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await tx
          .delete(labelQueue)
          .where(
            and(
              eq(labelQueue.companyId, ator.companyId),
              filtro.model ? eq(labelQueue.model, filtro.model) : undefined,
            ),
          );
        return this.lerFila(tx, ator.companyId);
      },
      ator.userId,
    );
  }

  /** Na ordem em que entraram: e a ordem em que saem no papel. */
  private async lerFila(tx: Executor, companyId: string): Promise<ItemDaFila[]> {
    const linhas = await tx
      .select({
        id: labelQueue.id,
        productId: labelQueue.productId,
        quantity: labelQueue.quantity,
        model: labelQueue.model,
        sku: products.sku,
        barcode: products.barcode,
        name: products.name,
        labelName: products.labelName,
        salePrice: products.salePrice,
      })
      .from(labelQueue)
      .innerJoin(
        products,
        and(eq(products.companyId, labelQueue.companyId), eq(products.id, labelQueue.productId)),
      )
      .where(and(eq(labelQueue.companyId, companyId), isNull(products.deletedAt)))
      .orderBy(asc(labelQueue.createdAt), asc(labelQueue.id));
    if (linhas.length === 0) return [];

    // O tamanho de todos de uma vez, e nao um por linha.
    const tamanhos = await tx
      .select({ productId: productAttributes.productId, value: attributeValues.value })
      .from(productAttributes)
      .innerJoin(attributes, eq(attributes.id, productAttributes.attributeId))
      .innerJoin(attributeValues, eq(attributeValues.id, productAttributes.valueId))
      .where(
        and(
          eq(productAttributes.companyId, companyId),
          inArray(
            productAttributes.productId,
            linhas.map((l) => l.productId),
          ),
          sql`lower(btrim(${attributes.name})) = 'tamanho'`,
        ),
      );
    const tamanhoDe = new Map(tamanhos.map((t) => [t.productId, t.value]));

    return linhas.map((l) => ({
      id: l.id,
      productId: l.productId,
      sku: l.sku,
      barcode: l.barcode,
      name: l.name,
      labelName: l.labelName ?? l.name,
      salePrice: l.salePrice,
      size: tamanhoDe.get(l.productId) ?? null,
      quantity: l.quantity,
      model: l.model === "roupa" ? "roupa" : "produto",
    }));
  }
}

function traduzir(erro: unknown): unknown {
  if (violou(erro, "uq_registry_label_queue_item")) {
    return new ConflictException(
      "Esse produto já está na fila nesse modelo: mude a quantidade dele.",
    );
  }
  if (/registry_label_queue_quantity_check/.test(motivoDoBanco(erro))) {
    return new BadRequestException("No máximo 999 etiquetas de um produto na fila.");
  }
  return erro;
}
