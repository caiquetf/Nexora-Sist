import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { ScopedDb, recordAudit, withTenantTransaction, type Database } from "@nexora/core";
import { and, asc, eq, sql } from "drizzle-orm";
import type {
  CreateAttributeInput,
  UpdateAttributeInput,
  UpdateAttributeValueInput,
} from "../api/attributes.dto.js";
import { attributeValues, attributes } from "../schema/products.js";
import { violouUnicidade } from "./erros.js";
import type { Ator } from "./partners.service.js";

/**
 * Atributos de produto: "Santo / devocao", "Material", "Tamanho".
 *
 * Volume pequeno - uma loja tem meia duzia de atributos e algumas centenas de
 * valores -, entao a lista vem inteira, com os valores dentro, numa ida so. O
 * formulario de produto precisa de todos para montar as escolhas.
 */

export interface ValorDeAtributo {
  readonly id: string;
  readonly value: string;
  readonly isActive: boolean;
  /** Quantos produtos usam: a pergunta de quem pensa em desativar. */
  readonly productCount: number;
}

export interface Atributo {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly isActive: boolean;
  readonly values: readonly ValorDeAtributo[];
}

type Tx = Parameters<Parameters<typeof withTenantTransaction>[2]>[0];

@Injectable()
export class AttributesService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(ator: Ator): Promise<Atributo[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) => this.listar(tx, ator.companyId),
      ator.userId,
    );
  }

  async create(ator: Ator, entrada: CreateAttributeInput): Promise<Atributo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [criado] = await escopo
          .insertInto(attributes, {
            name: entrada.name,
            position: entrada.position,
            createdBy: ator.userId,
          })
          .returning({ id: attributes.id })
          .catch(conflito("Já existe um atributo com este nome."));

        await this.acrescentarValores(tx, ator, criado!.id, entrada.values);

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "registry.attribute.create",
          entityType: "registry_attribute",
          entityId: criado!.id,
          after: { name: entrada.name, values: entrada.values.length },
        });
        return this.um(tx, ator.companyId, criado!.id);
      },
      ator.userId,
    );
  }

  async update(ator: Ator, id: string, entrada: UpdateAttributeInput): Promise<Atributo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const alterados = await escopo
          .update(
            attributes,
            {
              ...(entrada.name !== undefined ? { name: entrada.name } : {}),
              ...(entrada.position !== undefined ? { position: entrada.position } : {}),
              ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
              updatedBy: ator.userId,
            },
            eq(attributes.id, id),
          )
          .returning({ id: attributes.id })
          .catch(conflito("Já existe um atributo com este nome."));
        if (alterados.length === 0) throw new NotFoundException("Atributo não encontrado.");
        return this.um(tx, ator.companyId, id);
      },
      ator.userId,
    );
  }

  async addValue(ator: Ator, attributeId: string, valor: string): Promise<Atributo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.exigirAtributo(tx, ator.companyId, attributeId);
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await escopo
          .insertInto(attributeValues, { attributeId, value: valor, createdBy: ator.userId })
          .catch(conflito("Este valor já existe neste atributo."));
        return this.um(tx, ator.companyId, attributeId);
      },
      ator.userId,
    );
  }

  /**
   * Renomear um valor corrige TODOS os produtos que o usam, de uma vez - e o
   * motivo de o produto guardar o id do valor, e nao o texto.
   */
  async updateValue(
    ator: Ator,
    attributeId: string,
    valueId: string,
    entrada: UpdateAttributeValueInput,
  ): Promise<Atributo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const alterados = await escopo
          .update(
            attributeValues,
            {
              ...(entrada.value !== undefined ? { value: entrada.value } : {}),
              ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
              updatedBy: ator.userId,
            },
            and(eq(attributeValues.id, valueId), eq(attributeValues.attributeId, attributeId)),
          )
          .returning({ id: attributeValues.id })
          .catch(conflito("Este valor já existe neste atributo."));
        if (alterados.length === 0) throw new NotFoundException("Valor não encontrado.");
        return this.um(tx, ator.companyId, attributeId);
      },
      ator.userId,
    );
  }

  /**
   * Acrescenta o que falta e ignora o que ja existe - sem distinguir caixa.
   *
   * Usado pela criacao do atributo e pelo pacote do segmento, que roda de novo
   * sem duplicar nada. `ON CONFLICT DO NOTHING` no banco, e nao "le e depois
   * grava": dois cliques simultaneos atravessariam a leitura (CLAUDE.md,
   * defeito 5).
   */
  async acrescentarValores(
    tx: Tx,
    ator: Ator,
    attributeId: string,
    valores: readonly string[],
  ): Promise<number> {
    const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
    let novos = 0;
    for (const value of valores) {
      const linhas = await escopo
        .insertInto(attributeValues, { attributeId, value, createdBy: ator.userId })
        .onConflictDoNothing()
        .returning({ id: attributeValues.id });
      novos += linhas.length;
    }
    return novos;
  }

  /**
   * O id do valor, criando-o se ainda nao existe.
   *
   * E o que deixa o formulario de produto aceitar um santo novo digitado ali
   * mesmo, sem obrigar a ir a outra tela antes de terminar o cadastro.
   */
  async valorPorTexto(tx: Tx, ator: Ator, attributeId: string, valor: string): Promise<string> {
    await this.exigirAtributo(tx, ator.companyId, attributeId);
    await this.acrescentarValores(tx, ator, attributeId, [valor]);
    const { rows } = await tx.execute<{ id: string }>(sql`
      SELECT id FROM registry_attribute_values
       WHERE company_id = ${ator.companyId}
         AND attribute_id = ${attributeId}
         AND lower(value) = lower(${valor})
    `);
    return rows[0]!.id;
  }

  private async exigirAtributo(tx: Tx, companyId: string, id: string): Promise<void> {
    const [linha] = await tx
      .select({ id: attributes.id })
      .from(attributes)
      .where(and(eq(attributes.companyId, companyId), eq(attributes.id, id)))
      .limit(1);
    if (!linha) throw new NotFoundException("Atributo não encontrado nesta empresa.");
  }

  private async um(tx: Tx, companyId: string, id: string): Promise<Atributo> {
    const todos = await this.listar(tx, companyId);
    const achado = todos.find((a) => a.id === id);
    if (!achado) throw new NotFoundException("Atributo não encontrado.");
    return achado;
  }

  private async listar(tx: Tx, companyId: string): Promise<Atributo[]> {
    const lista = await tx
      .select()
      .from(attributes)
      .where(eq(attributes.companyId, companyId))
      .orderBy(asc(attributes.position), asc(sql`lower(${attributes.name})`));

    const { rows: valores } = await tx.execute<{
      id: string;
      attribute_id: string;
      value: string;
      is_active: boolean;
      product_count: number;
    }>(sql`
      SELECT v.id, v.attribute_id, v.value, v.is_active,
             (SELECT count(*)::int FROM registry_product_attributes pa
               JOIN registry_products p ON p.id = pa.product_id AND p.deleted_at IS NULL
              WHERE pa.value_id = v.id) AS product_count
        FROM registry_attribute_values v
       WHERE v.company_id = ${companyId}
       ORDER BY lower(v.value)
    `);

    return lista.map((a) => ({
      id: a.id,
      name: a.name,
      position: a.position,
      isActive: a.isActive,
      values: valores
        .filter((v) => v.attribute_id === a.id)
        .map((v) => ({
          id: v.id,
          value: v.value,
          isActive: v.is_active,
          productCount: Number(v.product_count),
        })),
    }));
  }
}

function conflito(frase: string) {
  return (erro: unknown): never => {
    if (violouUnicidade(erro)) throw new ConflictException(frase);
    throw erro;
  };
}
