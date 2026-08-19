import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  BranchSummary,
  CompanySummary,
  CreateBranchInput,
  CreateCompanyInput,
  TenancySeats,
  UpdateBranchInput,
  UpdateCompanyInput,
} from "@nexora/contracts";
import {
  branches,
  companies,
  recordAudit,
  userCompanyAccess,
  withTenantTransaction,
  type Database,
} from "@nexora/core";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { DATABASE } from "../persistence/database.module";
import { LicenseService } from "../licensing/license.service";

/**
 * Empresas e filiais.
 *
 * A empresa e a fronteira do isolamento; a filial e uma subdivisao operacional
 * dentro dela. Duas consequencias praticas atravessam este arquivo:
 *
 * - `companies` tem Row Level Security assimetrica (0008): DENTRO de um escopo
 *   so a propria empresa existe. Criar uma empresa nova acontece portanto FORA
 *   de escopo, que e o unico ponto em que isso e permitido.
 * - `branches` tem RLS comum, entao toda leitura e escrita passa por
 *   `withTenantTransaction`.
 */
@Injectable()
export class CompaniesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly license: LicenseService,
  ) {}

  /**
   * Empresas ativas da instalacao e o teto contratado.
   *
   * Separado da contagem de filiais porque as duas perguntas tem escopos
   * diferentes: empresas conta a INSTALACAO inteira, filiais conta UMA empresa.
   * Junta-las obrigaria quem so quer saber de empresas a informar uma empresa.
   */
  private async companySeats(): Promise<{ used: number; limit: number | null }> {
    const [linha] = await this.db
      .select({ total: count() })
      .from(companies)
      .where(and(eq(companies.isActive, true), isNull(companies.deletedAt)));

    return { used: linha?.total ?? 0, limit: this.license.capabilities().limits.companies };
  }

  async seats(companyId: string): Promise<TenancySeats> {
    const limites = this.license.capabilities().limits;

    const [filiais] = await withTenantTransaction(this.db, companyId, (tx) =>
      tx
        .select({ total: count() })
        .from(branches)
        .where(
          and(
            eq(branches.companyId, companyId),
            eq(branches.isActive, true),
            isNull(branches.deletedAt),
          ),
        ),
    );

    return {
      companies: await this.companySeats(),
      branches: { used: filiais?.total ?? 0, limit: limites.branches },
    };
  }

  /** A empresa do contexto. */
  async current(companyId: string): Promise<CompanySummary> {
    const [empresa] = await withTenantTransaction(this.db, companyId, (tx) =>
      tx.select().from(companies).where(eq(companies.id, companyId)).limit(1),
    );
    if (!empresa) throw new NotFoundException("Empresa nao encontrada.");
    return this.toSummary(empresa);
  }

  private toSummary(row: typeof companies.$inferSelect): CompanySummary {
    return {
      id: row.id,
      legalName: row.legalName,
      tradeName: row.tradeName,
      document: row.document,
      baseCurrency: row.baseCurrency,
      isActive: row.isActive,
    };
  }

  /**
   * Cria uma empresa nova na instalacao, com a matriz e o acesso de quem criou.
   *
   * Sem escopo publicado, de proposito: a policy do 0008 so permite inserir em
   * `companies` fora de um escopo, e a empresa que esta nascendo ainda nao e
   * escopo de ninguem. O escopo passa a existir no meio da transacao, logo apos
   * a insercao - mesmo movimento do bootstrap, e pelo mesmo motivo.
   */
  async create(
    actorId: string,
    input: CreateCompanyInput,
    meta: { ipAddress?: string | undefined },
  ): Promise<CompanySummary> {
    const assentos = await this.companySeats();
    if (assentos.limit !== null && assentos.used >= assentos.limit) {
      throw new BadRequestException(
        `A licenca permite ${assentos.limit} empresa(s) ativa(s), e a instalacao ja tem ` +
          `${assentos.used}. Nenhuma empresa existente sera desativada automaticamente.`,
      );
    }

    return this.db.transaction(async (tx) => {
      const [duplicada] = await tx
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.document, input.document))
        .limit(1);
      if (duplicada) {
        throw new ConflictException("Ja existe uma empresa com este CNPJ/CPF nesta instalacao.");
      }

      const [criada] = await tx
        .insert(companies)
        .values({
          legalName: input.legalName,
          tradeName: input.tradeName ?? null,
          document: input.document,
          baseCurrency: input.baseCurrency,
          createdBy: actorId,
        })
        .returning();

      // A empresa acabou de nascer, entao o escopo so passa a existir agora - e
      // as tabelas seguintes tem RLS.
      await tx.execute(sql`SELECT set_config('app.company_id', ${criada!.id}, true)`);
      await tx.execute(sql`SELECT set_config('app.user_id', ${actorId}, true)`);

      await tx.insert(branches).values({
        companyId: criada!.id,
        code: "001",
        name: input.headquartersName,
        isHeadquarters: true,
        createdBy: actorId,
      });

      // Quem cria ganha acesso como owner. Sem isto a empresa nasceria sem
      // ninguem capaz de entrar nela - orfa no primeiro instante de vida.
      await tx.insert(userCompanyAccess).values({
        userId: actorId,
        companyId: criada!.id,
        role: "owner",
        createdBy: actorId,
      });

      await recordAudit(tx, {
        companyId: criada!.id,
        userId: actorId,
        action: "core.company.create",
        entityType: "company",
        entityId: criada!.id,
        after: { legalName: criada!.legalName, document: criada!.document },
        ipAddress: meta.ipAddress,
      });

      return this.toSummary(criada!);
    });
  }

  async update(
    companyId: string,
    actorId: string,
    input: UpdateCompanyInput,
    meta: { ipAddress?: string | undefined },
  ): Promise<CompanySummary> {
    // O CNPJ NAO e alteravel aqui, e a ausencia e deliberada: ele identifica a
    // pessoa juridica dona dos documentos fiscais ja emitidos. Trocar o CNPJ de
    // uma empresa em operacao reescreveria a origem de notas que ja existem, o
    // que nao e uma edicao de cadastro - e uma empresa diferente.
    return withTenantTransaction(
      this.db,
      companyId,
      async (tx) => {
        const [antes] = await tx
          .select()
          .from(companies)
          .where(eq(companies.id, companyId))
          .limit(1);
        if (!antes) throw new NotFoundException("Empresa nao encontrada.");

        // Nada reconhecido para mudar: devolve o estado atual, sem `UPDATE` e
        // sem trilha. Um `UPDATE` sem colunas e SQL invalido, e a trilha registra
        // o que aconteceu - uma alteracao que nao houve nao entra nela.
        const mudancas =
          input.legalName !== undefined ||
          input.tradeName !== undefined ||
          input.baseCurrency !== undefined;
        if (!mudancas) return this.toSummary(antes);

        const [depois] = await tx
          .update(companies)
          .set({
            ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
            ...(input.tradeName !== undefined ? { tradeName: input.tradeName } : {}),
            ...(input.baseCurrency !== undefined ? { baseCurrency: input.baseCurrency } : {}),
          })
          .where(eq(companies.id, companyId))
          .returning();

        await recordAudit(tx, {
          companyId,
          userId: actorId,
          action: "core.company.update",
          entityType: "company",
          entityId: companyId,
          before: { legalName: antes.legalName, baseCurrency: antes.baseCurrency },
          after: { legalName: depois!.legalName, baseCurrency: depois!.baseCurrency },
          ipAddress: meta.ipAddress,
        });

        return this.toSummary(depois!);
      },
      actorId,
    );
  }

  async listBranches(companyId: string, includeInactive = false): Promise<BranchSummary[]> {
    const linhas = await withTenantTransaction(this.db, companyId, (tx) => {
      const filtros = [eq(branches.companyId, companyId), isNull(branches.deletedAt)];
      if (!includeInactive) filtros.push(eq(branches.isActive, true));
      return tx
        .select()
        .from(branches)
        .where(and(...filtros))
        .orderBy(branches.code);
    });

    return linhas.map((b) => ({
      id: b.id,
      code: b.code,
      name: b.name,
      document: b.document,
      isHeadquarters: b.isHeadquarters,
      isActive: b.isActive,
    }));
  }

  async createBranch(
    companyId: string,
    actorId: string,
    input: CreateBranchInput,
    meta: { ipAddress?: string | undefined },
  ): Promise<BranchSummary> {
    const assentos = await this.seats(companyId);
    const teto = assentos.branches.limit;
    if (teto !== null && assentos.branches.used >= teto) {
      throw new BadRequestException(
        `A licenca permite ${teto} filial(is) ativa(s) por empresa, e esta ja tem ` +
          `${assentos.branches.used}. Nenhuma filial existente sera desativada automaticamente.`,
      );
    }

    return withTenantTransaction(
      this.db,
      companyId,
      async (tx) => {
        const [duplicada] = await tx
          .select({ id: branches.id })
          .from(branches)
          .where(and(eq(branches.companyId, companyId), eq(branches.code, input.code)))
          .limit(1);
        if (duplicada) {
          throw new ConflictException(`Ja existe uma filial com o codigo "${input.code}".`);
        }

        const [criada] = await tx
          .insert(branches)
          .values({
            companyId,
            code: input.code,
            name: input.name,
            document: input.document ?? null,
            createdBy: actorId,
          })
          .returning();

        await recordAudit(tx, {
          companyId,
          userId: actorId,
          action: "core.branch.create",
          entityType: "branch",
          entityId: criada!.id,
          after: { code: criada!.code, name: criada!.name },
          ipAddress: meta.ipAddress,
        });

        return {
          id: criada!.id,
          code: criada!.code,
          name: criada!.name,
          document: criada!.document,
          isHeadquarters: criada!.isHeadquarters,
          isActive: criada!.isActive,
        };
      },
      actorId,
    );
  }

  async updateBranch(
    companyId: string,
    actorId: string,
    branchId: string,
    input: UpdateBranchInput,
    meta: { ipAddress?: string | undefined },
  ): Promise<BranchSummary> {
    return withTenantTransaction(
      this.db,
      companyId,
      async (tx) => {
        const [antes] = await tx
          .select()
          .from(branches)
          .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId)))
          .limit(1);
        // A RLS ja esconderia uma filial de outra empresa; o filtro explicito
        // esta aqui porque proteger duas vezes custa uma linha.
        if (!antes) throw new NotFoundException("Filial nao encontrada nesta empresa.");

        // A matriz nao se desativa: ela e a filial padrao de toda numeracao e de
        // todo movimento sem filial escolhida, e uma empresa sem matriz ativa
        // fica sem para onde lancar.
        if (input.isActive === false && antes.isHeadquarters) {
          throw new BadRequestException(
            "A matriz nao pode ser desativada. Eleja outra filial como matriz antes.",
          );
        }

        if (input.isActive === true) {
          const assentos = await this.seats(companyId);
          const teto = assentos.branches.limit;
          if (teto !== null && !antes.isActive && assentos.branches.used >= teto) {
            throw new BadRequestException(
              `A licenca permite ${teto} filial(is) ativa(s) por empresa, e esta ja tem ` +
                `${assentos.branches.used}. Reativar excederia o limite.`,
            );
          }
        }

        const mudancas =
          input.name !== undefined || input.document !== undefined || input.isActive !== undefined;
        if (!mudancas) {
          return {
            id: antes.id,
            code: antes.code,
            name: antes.name,
            document: antes.document,
            isHeadquarters: antes.isHeadquarters,
            isActive: antes.isActive,
          };
        }

        const [depois] = await tx
          .update(branches)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.document !== undefined ? { document: input.document } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          })
          .where(eq(branches.id, branchId))
          .returning();

        await recordAudit(tx, {
          companyId,
          userId: actorId,
          action: "core.branch.update",
          entityType: "branch",
          entityId: branchId,
          before: { name: antes.name, isActive: antes.isActive },
          after: { name: depois!.name, isActive: depois!.isActive },
          ipAddress: meta.ipAddress,
        });

        return {
          id: depois!.id,
          code: depois!.code,
          name: depois!.name,
          document: depois!.document,
          isHeadquarters: depois!.isHeadquarters,
          isActive: depois!.isActive,
        };
      },
      actorId,
    );
  }
}
