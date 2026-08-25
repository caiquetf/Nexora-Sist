import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { caminhoDaConta, ladoNormalDe, type NaturezaDaConta } from "../domain/conta.js";
import { accounts, costCenters } from "../schema/finance.js";

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string;
}

export interface EntradaDeConta {
  readonly code: string;
  readonly name: string;
  readonly kind: NaturezaDaConta;
  readonly parentId?: string | null;
  readonly isPostable?: boolean;
}

export interface ContaResumo {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly path: string;
  readonly kind: NaturezaDaConta;
  readonly normalSide: string;
  readonly isPostable: boolean;
  readonly isActive: boolean;
  /** Quantos niveis abaixo da raiz - para a tela indentar sem recalcular. */
  readonly nivel: number;
}

export interface EntradaDeCentro {
  readonly code: string;
  readonly name: string;
}

/**
 * Plano de contas e centros de custo.
 *
 * A hierarquia usa `path` materializado, como as categorias de produto: somar
 * uma subarvore no balancete e um `LIKE '1.01.%'`, e nao uma consulta recursiva
 * por linha.
 */
@Injectable()
export class ContasService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async criar(ator: Ator, entrada: EntradaDeConta): Promise<ContaResumo> {
    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const pai = entrada.parentId ? await this.exigirConta(tx, ator, entrada.parentId) : null;

        // A natureza vem do PAI quando ha pai: uma despesa dentro de "Ativo"
        // seria um erro que so aparece meses depois, num balancete que nao
        // fecha por grupo.
        const kind = pai ? (pai.kind as NaturezaDaConta) : entrada.kind;
        if (pai && entrada.kind !== kind) {
          throw new BadRequestException(
            `A conta pai é de natureza "${pai.kind}". A filha não pode ser "${entrada.kind}".`,
          );
        }

        // O pai deixa de receber lancamento no instante em que ganha filha:
        // lancar na sintetica E na analitica faz o balancete somar em dobro.
        if (pai?.isPostable) {
          await escopo.update(accounts, { isPostable: false }, eq(accounts.id, pai.id));
        }

        const novo = uuidv7();
        await escopo.insertInto(accounts, {
          id: novo,
          code: entrada.code,
          name: entrada.name,
          parentId: pai?.id ?? null,
          path: caminhoDaConta(entrada.code, pai?.path ?? null),
          kind,
          normalSide: ladoNormalDe(kind),
          isPostable: entrada.isPostable ?? true,
          createdBy: ator.userId,
        });

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "finance.account.create",
          entityType: "finance_account",
          entityId: novo,
          after: { code: entrada.code, name: entrada.name, kind },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
        return novo;
      },
      ator.userId,
    );

    const conta = await this.detalhe(ator, id);
    return conta;
  }

  async detalhe(ator: Ator, id: string): Promise<ContaResumo> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const conta = await this.exigirConta(tx, ator, id);
        // Quantas contas tem caminho que e prefixo ESTRITO do meu: sao os
        // ancestrais, e a contagem deles e a profundidade.
        const [ancestrais] = await tx
          .select({ total: sql<number>`COUNT(*)::int` })
          .from(accounts)
          .where(
            and(
              eq(accounts.companyId, ator.companyId),
              isNull(accounts.deletedAt),
              sql`${conta.path} LIKE ${accounts.path} || '%'`,
              sql`${accounts.path} <> ${conta.path}`,
            ),
          );
        return paraResumo(conta, Number(ancestrais?.total ?? 0));
      },
      ator.userId,
    );
  }

  /** O plano inteiro, na ordem do codigo - que e a ordem da arvore. */
  async listar(ator: Ator, incluirInativas = false): Promise<readonly ContaResumo[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const condicoes = [eq(accounts.companyId, ator.companyId), isNull(accounts.deletedAt)];
        if (!incluirInativas) condicoes.push(eq(accounts.isActive, true));
        const linhas = await tx
          .select()
          .from(accounts)
          .where(and(...condicoes))
          .orderBy(asc(accounts.path));

        // O NIVEL e o numero de ancestrais, e nao uma conta de pontos no
        // caminho: o codigo de uma conta ja costuma trazer pontos dentro
        // ("4.01.001"), e conta-los dizia nivel 3 onde ha 1. Aqui a arvore
        // inteira ja esta em memoria, entao a resposta sai exata e de graca.
        const caminhos = linhas.map((l) => l.path);
        return linhas.map((linha) =>
          paraResumo(
            linha,
            caminhos.filter((outro) => outro !== linha.path && linha.path.startsWith(outro)).length,
          ),
        );
      },
      ator.userId,
    );
  }

  async criarCentro(ator: Ator, entrada: EntradaDeCentro): Promise<{ id: string }> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const id = uuidv7();
        await escopo.insertInto(costCenters, {
          id,
          code: entrada.code,
          name: entrada.name,
          createdBy: ator.userId,
        });
        return { id };
      },
      ator.userId,
    );
  }

  async listarCentros(ator: Ator): Promise<readonly { id: string; code: string; name: string }[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) =>
        tx
          .select({ id: costCenters.id, code: costCenters.code, name: costCenters.name })
          .from(costCenters)
          .where(
            and(
              eq(costCenters.companyId, ator.companyId),
              eq(costCenters.isActive, true),
              isNull(costCenters.deletedAt),
            ),
          )
          .orderBy(asc(costCenters.code)),
      ator.userId,
    );
  }

  private async exigirConta(
    tx: Executor,
    ator: Ator,
    id: string,
  ): Promise<typeof accounts.$inferSelect> {
    const [linha] = await tx
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.companyId, ator.companyId),
          eq(accounts.id, id),
          isNull(accounts.deletedAt),
        ),
      )
      .limit(1);
    if (!linha) throw new NotFoundException("Conta não encontrada nesta empresa.");
    return linha;
  }
}

function paraResumo(linha: typeof accounts.$inferSelect, nivel = 0): ContaResumo {
  return {
    id: linha.id,
    code: linha.code,
    name: linha.name,
    parentId: linha.parentId,
    path: linha.path,
    kind: linha.kind as NaturezaDaConta,
    normalSide: linha.normalSide,
    isPostable: linha.isPostable,
    isActive: linha.isActive,
    nivel,
  };
}
