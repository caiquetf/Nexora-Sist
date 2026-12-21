import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  recordAudit,
  userCompanyAccess,
  users,
  withTenantTransaction,
  type Database,
} from "@nexora/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import { discountPolicy, discountUserLimits } from "../schema/sales.js";
import type { Ator } from "./vendas.service.js";

/**
 * A politica de desconto: o limite padrao da loja e o limite de cada pessoa.
 *
 * O dono fica de fora das duas coisas: ele e sem limite e isso nao se
 * configura. Um gerente com permissao de configurar poderia, de outro jeito,
 * zerar o limite do dono - e o dono descobriria no caixa, com o cliente na
 * frente.
 */

export interface LimiteDaPessoa {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
  /** O limite que vale para ela agora; null e sem limite. */
  readonly limitPercent: string | null;
  /** Tem limite proprio, ou segue o padrao da loja? */
  readonly proprio: boolean;
}

export interface PoliticaDeDesconto {
  readonly defaultLimitPercent: string;
  /** "No dinheiro ou no Pix, 10%": 0 e sem desconto de pagamento. */
  readonly paymentDiscountPercent: string;
  readonly paymentDiscountMethods: readonly string[];
  readonly pessoas: readonly LimiteDaPessoa[];
}

@Injectable()
export class DescontosService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async politica(ator: Ator): Promise<PoliticaDeDesconto> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [politica] = await tx
          .select({
            limite: discountPolicy.defaultLimitPercent,
            pagamento: discountPolicy.paymentDiscountPercent,
            formas: discountPolicy.paymentDiscountMethods,
          })
          .from(discountPolicy)
          .where(eq(discountPolicy.companyId, ator.companyId))
          .limit(1);
        const padrao = politica?.limite ?? "0";

        // `user_company_access` e `users` ficam fora da RLS (kernel:0001):
        // o filtro por empresa aqui e o que isola, e por isso esta escrito.
        const membros = await tx
          .select({
            userId: users.id,
            name: users.name,
            email: users.email,
            role: userCompanyAccess.role,
          })
          .from(userCompanyAccess)
          .innerJoin(users, eq(users.id, userCompanyAccess.userId))
          .where(
            and(
              eq(userCompanyAccess.companyId, ator.companyId),
              eq(userCompanyAccess.isActive, true),
              isNull(users.deletedAt),
            ),
          )
          .orderBy(asc(users.name));

        const proprios = await tx
          .select({ userId: discountUserLimits.userId, limite: discountUserLimits.limitPercent })
          .from(discountUserLimits)
          .where(eq(discountUserLimits.companyId, ator.companyId));
        const porPessoa = new Map(proprios.map((p) => [p.userId, p.limite]));

        return {
          defaultLimitPercent: padrao,
          paymentDiscountPercent: politica?.pagamento ?? "0",
          paymentDiscountMethods: politica?.formas ?? ["cash", "pix"],
          pessoas: membros.map((m) => {
            const proprio = porPessoa.has(m.userId);
            return {
              ...m,
              limitPercent: m.role === "owner" ? null : proprio ? porPessoa.get(m.userId)! : padrao,
              proprio: m.role !== "owner" && proprio,
            };
          }),
        };
      },
      ator.userId,
    );
  }

  async definirPadrao(ator: Ator, limite: string): Promise<PoliticaDeDesconto> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [antes] = await tx
          .select({ limite: discountPolicy.defaultLimitPercent })
          .from(discountPolicy)
          .where(eq(discountPolicy.companyId, ator.companyId))
          .limit(1);
        await tx
          .insert(discountPolicy)
          .values({
            companyId: ator.companyId,
            defaultLimitPercent: limite,
            createdBy: ator.userId,
          })
          .onConflictDoUpdate({
            target: discountPolicy.companyId,
            set: { defaultLimitPercent: limite, updatedBy: ator.userId },
          });
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "sales.discount_policy.default",
          entityType: "sales_discount_policy",
          entityId: ator.companyId,
          before: { defaultLimitPercent: antes?.limite ?? "0" },
          after: { defaultLimitPercent: limite },
        });
      },
      ator.userId,
    );
    return this.politica(ator);
  }

  /**
   * O desconto de pagamento da loja: percentual e as formas em que vale.
   *
   * Regra da LOJA, e por isso configurada aqui, e nao no limite de cada um. Ela
   * entra no limite de quem vende (o que sobra do limite e o que a pessoa ainda
   * pode negociar), mas passa inteira mesmo para quem tem limite menor.
   */
  async definirPagamento(
    ator: Ator,
    percentual: string,
    formas: readonly string[],
  ): Promise<PoliticaDeDesconto> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [antes] = await tx
          .select({
            percentual: discountPolicy.paymentDiscountPercent,
            formas: discountPolicy.paymentDiscountMethods,
          })
          .from(discountPolicy)
          .where(eq(discountPolicy.companyId, ator.companyId))
          .limit(1);
        const valores = {
          paymentDiscountPercent: percentual,
          paymentDiscountMethods: [...formas],
        };
        await tx
          .insert(discountPolicy)
          .values({ companyId: ator.companyId, ...valores, createdBy: ator.userId })
          .onConflictDoUpdate({
            target: discountPolicy.companyId,
            set: { ...valores, updatedBy: ator.userId },
          });
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "sales.discount_policy.payment",
          entityType: "sales_discount_policy",
          entityId: ator.companyId,
          before: antes ?? { percentual: "0", formas: ["cash", "pix"] },
          after: { percentual, formas },
        });
      },
      ator.userId,
    );
    return this.politica(ator);
  }

  /**
   * O limite proprio de uma pessoa. `limite` nulo e "sem limite"; para voltar
   * ao padrao da loja, `voltarAoPadrao`.
   */
  async definirDaPessoa(
    ator: Ator,
    userId: string,
    limite: string | null,
  ): Promise<PoliticaDeDesconto> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.exigirPessoa(tx, ator.companyId, userId);
        await tx
          .insert(discountUserLimits)
          .values({
            companyId: ator.companyId,
            userId,
            limitPercent: limite,
            createdBy: ator.userId,
          })
          .onConflictDoUpdate({
            target: [discountUserLimits.companyId, discountUserLimits.userId],
            set: { limitPercent: limite, updatedBy: ator.userId },
          });
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "sales.discount_policy.user",
          entityType: "user",
          entityId: userId,
          after: { limitPercent: limite },
        });
      },
      ator.userId,
    );
    return this.politica(ator);
  }

  async voltarAoPadrao(ator: Ator, userId: string): Promise<PoliticaDeDesconto> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.exigirPessoa(tx, ator.companyId, userId);
        await tx
          .delete(discountUserLimits)
          .where(
            and(
              eq(discountUserLimits.companyId, ator.companyId),
              eq(discountUserLimits.userId, userId),
            ),
          );
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "sales.discount_policy.user_default",
          entityType: "user",
          entityId: userId,
        });
      },
      ator.userId,
    );
    return this.politica(ator);
  }

  private async exigirPessoa(
    tx: Parameters<Parameters<typeof withTenantTransaction>[2]>[0],
    companyId: string,
    userId: string,
  ): Promise<void> {
    const [vinculo] = await tx
      .select({ role: userCompanyAccess.role })
      .from(userCompanyAccess)
      .where(and(eq(userCompanyAccess.companyId, companyId), eq(userCompanyAccess.userId, userId)))
      .limit(1);
    if (!vinculo) throw new NotFoundException("Pessoa não encontrada nesta empresa.");
    if (vinculo.role === "owner") {
      throw new BadRequestException("O dono não tem limite de desconto, e isso não se configura.");
    }
  }
}
