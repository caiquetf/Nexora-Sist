import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { recordAudit, withTenantTransaction, type Database, type Executor } from "@nexora/core";
import { and, count, desc, eq, gt } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { selosDaCompra } from "../domain/fidelidade.js";
import { loyaltyCards, loyaltyEntries, loyaltyProgram, orders } from "../schema/sales.js";
import { CATALOGO_PARA_VENDA, type CatalogoParaVenda } from "./ports.js";
import type { Ator } from "./vendas.service.js";

/**
 * O cartao fidelidade: a regra da loja, o saldo de cada cliente e o livro.
 *
 * As escritas no livro acontecem DENTRO da transacao da venda, por funcoes que
 * recebem o `tx` (CLAUDE.md, defeito 2): o selo e o premio sao parte da venda,
 * e uma venda gravada sem o selo dela - ou um premio usado sem a venda - seria
 * o cartao de papel de novo, so que mentindo.
 *
 * Quem decide quantos selos uma compra da e o BANCO (sales:0008). A aplicacao
 * so evita pedir o que ele recusaria.
 */

export interface ProgramaDeFidelidade {
  readonly isActive: boolean;
  readonly stepAmount: string;
  readonly stampsForReward: number;
  readonly rewardAmount: string;
}

export interface CartaoDeFidelidade {
  readonly customerId: string;
  readonly stamps: number;
  /** Ja da para usar o premio nesta compra? */
  readonly premioDisponivel: boolean;
  readonly programa: ProgramaDeFidelidade;
}

export interface LancamentoDeFidelidade {
  readonly id: string;
  readonly orderId: string;
  readonly orderNumber: string | null;
  readonly kind: "earn" | "redeem" | "unearn" | "restore";
  readonly stamps: number;
  readonly createdAt: Date;
}

const DESLIGADO: ProgramaDeFidelidade = {
  isActive: false,
  stepAmount: "100",
  stampsForReward: 10,
  rewardAmount: "150",
};

export async function programaNaTransacao(
  tx: Executor,
  companyId: string,
): Promise<ProgramaDeFidelidade> {
  const [linha] = await tx
    .select()
    .from(loyaltyProgram)
    .where(eq(loyaltyProgram.companyId, companyId))
    .limit(1);
  return linha
    ? {
        isActive: linha.isActive,
        stepAmount: linha.stepAmount,
        stampsForReward: linha.stampsForReward,
        rewardAmount: linha.rewardAmount,
      }
    : DESLIGADO;
}

export async function selosNaTransacao(
  tx: Executor,
  companyId: string,
  customerId: string,
): Promise<number> {
  const [linha] = await tx
    .select({ stamps: loyaltyCards.stamps })
    .from(loyaltyCards)
    .where(and(eq(loyaltyCards.companyId, companyId), eq(loyaltyCards.customerId, customerId)))
    .limit(1);
  return linha?.stamps ?? 0;
}

/**
 * Os selos da venda concluida, se ela da selo. Devolve quantos foram.
 *
 * Programa desligado, compra abaixo do passo ou com desconto de pagamento: zero,
 * sem lancamento - nao e erro, e a regra.
 */
export async function ganharNaTransacao(
  tx: Executor,
  ator: Ator,
  venda: {
    readonly id: string;
    readonly customerId: string;
    readonly total: string;
    readonly paymentDiscount: string;
  },
): Promise<number> {
  const programa = await programaNaTransacao(tx, ator.companyId);
  if (!programa.isActive) return 0;
  const selos = selosDaCompra(venda.total, programa.stepAmount, venda.paymentDiscount);
  if (selos < 1) return 0;
  await tx.insert(loyaltyEntries).values({
    id: uuidv7(),
    companyId: ator.companyId,
    customerId: venda.customerId,
    orderId: venda.id,
    kind: "earn",
    // O gatilho recalcula do total gravado; este numero e so o que a aplicacao
    // espera, e ele vence se divergir.
    stamps: selos,
    createdBy: ator.userId,
  });
  return selos;
}

/** O premio usado na venda: tira os selos do cartao. */
export async function resgatarNaTransacao(
  tx: Executor,
  ator: Ator,
  venda: { readonly id: string; readonly customerId: string },
  selos: number,
): Promise<void> {
  await tx.insert(loyaltyEntries).values({
    id: uuidv7(),
    companyId: ator.companyId,
    customerId: venda.customerId,
    orderId: venda.id,
    kind: "redeem",
    stamps: selos,
    createdBy: ator.userId,
  });
}

/**
 * A venda voltou: o premio usado nela volta para o cartao, e os selos que ela
 * deu saem.
 *
 * Nessa ordem, e os selos ganhos saem so ATE o que o cartao tem: se o cliente
 * ja usou esses selos num premio, a devolucao nao deixa o cartao negativo - a
 * loja perde aqueles selos, e a devolucao da mercadoria nao trava por causa
 * de um adesivo.
 */
export async function estornarNaTransacao(
  tx: Executor,
  ator: Ator,
  venda: { readonly id: string; readonly customerId: string },
): Promise<void> {
  const lancamentos = await tx
    .select({ kind: loyaltyEntries.kind, stamps: loyaltyEntries.stamps })
    .from(loyaltyEntries)
    .where(and(eq(loyaltyEntries.companyId, ator.companyId), eq(loyaltyEntries.orderId, venda.id)));
  const de = (kind: string) => lancamentos.find((l) => l.kind === kind)?.stamps ?? 0;

  const base = {
    companyId: ator.companyId,
    customerId: venda.customerId,
    orderId: venda.id,
    createdBy: ator.userId,
  };
  if (de("redeem") > 0 && de("restore") === 0) {
    await tx.insert(loyaltyEntries).values({
      ...base,
      id: uuidv7(),
      kind: "restore",
      stamps: de("redeem"),
    });
  }
  if (de("earn") > 0 && de("unearn") === 0) {
    const saldo = await selosNaTransacao(tx, ator.companyId, venda.customerId);
    const sai = Math.min(de("earn"), saldo);
    if (sai > 0) {
      await tx
        .insert(loyaltyEntries)
        .values({ ...base, id: uuidv7(), kind: "unearn", stamps: sai });
    }
  }
}

@Injectable()
export class FidelidadeService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_PARA_VENDA) private readonly catalogo: CatalogoParaVenda,
  ) {}

  programa(ator: Ator): Promise<ProgramaDeFidelidade> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) => programaNaTransacao(tx, ator.companyId),
      ator.userId,
    );
  }

  async definirPrograma(ator: Ator, regra: ProgramaDeFidelidade): Promise<ProgramaDeFidelidade> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const antes = await programaNaTransacao(tx, ator.companyId);
        await tx
          .insert(loyaltyProgram)
          .values({ companyId: ator.companyId, ...regra, createdBy: ator.userId })
          .onConflictDoUpdate({
            target: loyaltyProgram.companyId,
            set: { ...regra, updatedBy: ator.userId },
          });
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "sales.loyalty.program",
          entityType: "sales_loyalty_program",
          entityId: ator.companyId,
          before: { ...antes },
          after: { ...regra },
        });
      },
      ator.userId,
    );
    return this.programa(ator);
  }

  async cartao(ator: Ator, customerId: string): Promise<CartaoDeFidelidade> {
    const cliente = await this.catalogo.cliente(ator.companyId, customerId);
    if (!cliente) throw new NotFoundException("Cliente não encontrado nesta empresa.");
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const programa = await programaNaTransacao(tx, ator.companyId);
        const stamps = await selosNaTransacao(tx, ator.companyId, customerId);
        return {
          customerId,
          stamps,
          premioDisponivel: programa.isActive && stamps >= programa.stampsForReward,
          programa,
        };
      },
      ator.userId,
    );
  }

  /** O livro de um cliente, do mais recente para o mais antigo. */
  lancamentos(ator: Ator, customerId: string): Promise<readonly LancamentoDeFidelidade[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const linhas = await tx
          .select({
            id: loyaltyEntries.id,
            orderId: loyaltyEntries.orderId,
            orderNumber: orders.orderNumber,
            kind: loyaltyEntries.kind,
            stamps: loyaltyEntries.stamps,
            createdAt: loyaltyEntries.createdAt,
          })
          .from(loyaltyEntries)
          .innerJoin(
            orders,
            and(
              eq(orders.companyId, loyaltyEntries.companyId),
              eq(orders.id, loyaltyEntries.orderId),
            ),
          )
          .where(
            and(
              eq(loyaltyEntries.companyId, ator.companyId),
              eq(loyaltyEntries.customerId, customerId),
            ),
          )
          .orderBy(desc(loyaltyEntries.createdAt))
          .limit(200);
        return linhas.map((l) => ({ ...l, kind: l.kind as LancamentoDeFidelidade["kind"] }));
      },
      ator.userId,
    );
  }

  /**
   * Os cartoes com selo, do mais cheio para o mais vazio: quem esta perto do
   * premio aparece primeiro.
   */
  async cartoes(
    ator: Ator,
    pagina: { readonly page: number; readonly pageSize: number },
  ): Promise<{
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
    readonly programa: ProgramaDeFidelidade;
    readonly items: readonly { customerId: string; customerName: string; stamps: number }[];
  }> {
    const resultado = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const onde = and(eq(loyaltyCards.companyId, ator.companyId), gt(loyaltyCards.stamps, 0));
        const linhas = await tx
          .select({ customerId: loyaltyCards.customerId, stamps: loyaltyCards.stamps })
          .from(loyaltyCards)
          .where(onde)
          .orderBy(desc(loyaltyCards.stamps), desc(loyaltyCards.updatedAt))
          .limit(pagina.pageSize)
          .offset((pagina.page - 1) * pagina.pageSize);
        const [contagem] = await tx.select({ total: count() }).from(loyaltyCards).where(onde);
        return {
          linhas,
          total: Number(contagem?.total ?? 0),
          programa: await programaNaTransacao(tx, ator.companyId),
        };
      },
      ator.userId,
    );

    // Os nomes DEPOIS da transacao, pelos ids que a pagina tem (CLAUDE.md,
    // defeitos 2 e 3): a porta abre a propria transacao.
    const items = [];
    for (const l of resultado.linhas) {
      const cliente = await this.catalogo.cliente(ator.companyId, l.customerId);
      items.push({
        ...l,
        customerName: cliente?.name ?? "(cliente removido do cadastro)",
      });
    }
    return {
      page: pagina.page,
      pageSize: pagina.pageSize,
      total: resultado.total,
      programa: resultado.programa,
      items,
    };
  }
}
