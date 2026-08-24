import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { ScopedDb, recordAudit, withTenantTransaction, type Database } from "@nexora/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { warehouses } from "../schema/inventory.js";
import type { Ator } from "./movimentos.service.js";

export interface DepositoResumo {
  readonly id: string;
  readonly branchId: string;
  readonly code: string;
  readonly name: string;
  readonly isDefault: boolean;
  readonly isActive: boolean;
  readonly allowNegative: boolean;
}

export interface EntradaDeDeposito {
  readonly branchId: string;
  readonly code: string;
  readonly name: string;
  readonly isDefault?: boolean;
  readonly isActive?: boolean;
  readonly allowNegative?: boolean;
}

/** Depositos da empresa. */
@Injectable()
export class DepositosService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async listar(ator: Ator): Promise<readonly DepositoResumo[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const linhas = await tx
          .select()
          .from(warehouses)
          .where(and(eq(warehouses.companyId, ator.companyId), isNull(warehouses.deletedAt)))
          .orderBy(asc(warehouses.code));
        return linhas.map((l) => this.resumo(l));
      },
      ator.userId,
    );
  }

  async criar(ator: Ator, entrada: EntradaDeDeposito): Promise<DepositoResumo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });

        // Um padrao por filial. O indice do banco tambem garante; aqui a
        // mensagem e melhor, e o caminho normal - trocar qual e o padrao - fica
        // sendo uma troca, e nao uma recusa.
        if (entrada.isDefault) await this.tirarPadrao(escopo, entrada.branchId);

        const id = uuidv7();
        await escopo
          .insertInto(warehouses, {
            id,
            branchId: entrada.branchId,
            code: entrada.code,
            name: entrada.name,
            isDefault: entrada.isDefault ?? false,
            isActive: entrada.isActive ?? true,
            allowNegative: entrada.allowNegative ?? false,
            createdBy: ator.userId,
          })
          .catch(conflitoDeCodigo);

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "inventory.warehouse.create",
          entityType: "inventory_warehouse",
          entityId: id,
          after: { code: entrada.code, name: entrada.name },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        const [criado] = await escopo.selectFrom(warehouses, eq(warehouses.id, id)).limit(1);
        return this.resumo(criado as typeof warehouses.$inferSelect);
      },
      ator.userId,
    );
  }

  /**
   * Edita o deposito: nome, padrao, politica de negativo, e reativacao.
   *
   * Sem esta rota, desativar era IRREVERSIVEL pela API e a politica de saldo
   * negativo ficava congelada na criacao - e a decisao entre "o balcao para" e
   * "o estoque fica negativo" e justamente a que muda com a rotina da loja.
   */
  async atualizar(
    ator: Ator,
    id: string,
    entrada: Partial<EntradaDeDeposito>,
  ): Promise<DepositoResumo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [antes] = await escopo.selectFrom(warehouses, eq(warehouses.id, id)).limit(1);
        if (!antes) throw new BadRequestException("Depósito não encontrado nesta empresa.");
        const atual = antes as typeof warehouses.$inferSelect;

        if (entrada.isDefault) await this.tirarPadrao(escopo, entrada.branchId ?? atual.branchId);

        await escopo
          .update(
            warehouses,
            {
              // `updatedBy` no SET porque um PATCH que so troca o padrao pode
              // nao ter nenhum outro campo - e UPDATE sem SET e recusado pelo
              // driver. Ja custou um 500 na Fase 5.
              updatedBy: ator.userId,
              ...(entrada.code !== undefined ? { code: entrada.code } : {}),
              ...(entrada.name !== undefined ? { name: entrada.name } : {}),
              ...(entrada.branchId !== undefined ? { branchId: entrada.branchId } : {}),
              ...(entrada.isDefault !== undefined ? { isDefault: entrada.isDefault } : {}),
              ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
              ...(entrada.allowNegative !== undefined
                ? { allowNegative: entrada.allowNegative }
                : {}),
            },
            eq(warehouses.id, id),
          )
          .catch(conflitoDeCodigo);

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "inventory.warehouse.update",
          entityType: "inventory_warehouse",
          entityId: id,
          before: { isActive: atual.isActive, allowNegative: atual.allowNegative },
          after: { isActive: entrada.isActive, allowNegative: entrada.allowNegative },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        const [depois] = await escopo.selectFrom(warehouses, eq(warehouses.id, id)).limit(1);
        return this.resumo(depois as typeof warehouses.$inferSelect);
      },
      ator.userId,
    );
  }

  /**
   * Desativar um deposito NAO apaga o que ha nele.
   *
   * O saldo continua, o historico continua, e a consulta continua respondendo.
   * O que muda e que ele deixa de receber movimento novo. Apagar deposito com
   * saldo seria perder a contrapartida de movimentos que existem no livro - e o
   * livro nao pode ser apagado.
   */
  async desativar(ator: Ator, id: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [deposito] = await escopo.selectFrom(warehouses, eq(warehouses.id, id)).limit(1);
        if (!deposito) throw new BadRequestException("Depósito não encontrado nesta empresa.");

        await escopo.update(
          warehouses,
          { isActive: false, isDefault: false },
          eq(warehouses.id, id),
        );
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "inventory.warehouse.deactivate",
          entityType: "inventory_warehouse",
          entityId: id,
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );
  }

  private async tirarPadrao(escopo: ScopedDb, branchId: string): Promise<void> {
    await escopo.update(
      warehouses,
      { isDefault: false },
      and(eq(warehouses.branchId, branchId), eq(warehouses.isDefault, true))!,
    );
  }

  private resumo(linha: typeof warehouses.$inferSelect): DepositoResumo {
    return {
      id: linha.id,
      branchId: linha.branchId,
      code: linha.code,
      name: linha.name,
      isDefault: linha.isDefault,
      isActive: linha.isActive,
      allowNegative: linha.allowNegative,
    };
  }
}

function conflitoDeCodigo(erro: unknown): never {
  const texto = mensagemDoBanco(erro);
  if (/duplicate key|unique constraint/i.test(texto)) {
    throw new ConflictException("Já existe um depósito com este código nesta empresa.");
  }
  throw erro;
}

/**
 * O erro que o PostgreSQL de fato mandou.
 *
 * O Drizzle embrulha a falha numa mensagem sobre a CONSULTA e guarda o erro do
 * driver em `cause`. Olhando so o embrulho, a violacao de indice unico chega ao
 * operador como 500 - "erro interno" no lugar de "este codigo ja existe".
 */
function mensagemDoBanco(erro: unknown): string {
  const partes: string[] = [];
  let atual: unknown = erro;
  while (atual instanceof Error) {
    partes.push(atual.message);
    atual = atual.cause;
  }
  return partes.join(" | ");
}
