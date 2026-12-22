import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  recordAudit,
  violouUnicidade,
  withTenantTransaction,
  type Database,
} from "@nexora/core";
import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import type {
  CreateClientInput,
  CreateInstallationInput,
  CreatePlanInput,
  ListClientsQuery,
  UpdateClientInput,
  UpdateInstallationInput,
  UpdatePlanInput,
} from "../api/central.dto.js";
import {
  situacaoDaCobranca,
  situacaoDaInstalacao,
  type ModeloDeCobranca,
  type SituacaoDaCobranca,
  type SituacaoDaInstalacao,
} from "../domain/licenca.js";
import { charges, clients, installations, licenses, plans } from "../schema/central.js";
import { MODULOS_VENDAVEIS, type ModulosVendaveis } from "./ports.js";

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string;
  readonly userAgent?: string;
}

export type Tx = Parameters<Parameters<typeof withTenantTransaction>[2]>[0];

/** "Hoje" no calendario de quem cobra, e nao em UTC. */
const FUSO = "America/Sao_Paulo";
export function hojeNoFuso(agora: Date = new Date()): string {
  return agora.toLocaleDateString("sv-SE", { timeZone: FUSO });
}

export interface Plano {
  readonly id: string;
  readonly name: string;
  readonly edition: string;
  readonly billingModel: ModeloDeCobranca;
  readonly modules: readonly string[];
  readonly maxUsers: number | null;
  readonly maxBranches: number | null;
  readonly maxCompanies: number | null;
  readonly price: string;
  readonly termMonths: number;
  readonly graceDays: number;
  readonly isActive: boolean;
  readonly installationCount: number;
}

export interface ResumoDeLicenca {
  readonly id: string;
  readonly licenseId: string;
  readonly edition: string;
  readonly billingModel: ModeloDeCobranca;
  readonly modules: readonly string[];
  readonly validUntil: string | null;
  readonly perpetualSince: string | null;
  readonly maintenanceUntil: string | null;
  readonly graceDays: number | null;
  readonly issuedAt: string;
  readonly planName: string | null;
}

export interface Cobranca {
  readonly id: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly installationId: string | null;
  readonly installationCode: string | null;
  readonly description: string;
  readonly amount: string;
  readonly dueDate: string;
  readonly paidOn: string | null;
  readonly paidAmount: string | null;
  readonly paymentMethod: string | null;
  readonly canceledAt: string | null;
  readonly cancelReason: string | null;
  readonly notes: string | null;
  readonly status: SituacaoDaCobranca;
}

export interface InstalacaoResumo {
  readonly id: string;
  readonly code: string;
  readonly label: string | null;
  readonly planId: string | null;
  readonly planName: string | null;
  readonly isActive: boolean;
  readonly situation: SituacaoDaInstalacao;
  readonly lastLicense: ResumoDeLicenca | null;
}

export interface ClienteResumo {
  readonly id: string;
  readonly name: string;
  readonly document: string;
  readonly phone: string | null;
  readonly isActive: boolean;
  readonly installationCount: number;
  readonly openAmount: string;
  readonly overdueAmount: string;
}

export interface ClienteDetalhe {
  readonly id: string;
  readonly name: string;
  readonly document: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly notes: string | null;
  readonly isActive: boolean;
  readonly installations: readonly InstalacaoResumo[];
  readonly charges: readonly Cobranca[];
}

export interface InstalacaoDetalhe extends InstalacaoResumo {
  readonly notes: string | null;
  readonly client: { readonly id: string; readonly name: string; readonly document: string };
  readonly licenses: readonly ResumoDeLicenca[];
  readonly charges: readonly Cobranca[];
}

/**
 * A lista de clientes vem inteira ate este teto, e diz quando passou dele.
 *
 * Uma janela fixa calada esconderia o cliente 501 e a busca afirmaria que ele
 * nao existe (CLAUDE.md, defeito 3). Aqui a tela recebe `truncated` e pede
 * para refinar a busca, em vez de mentir.
 */
const TETO_DA_LISTA = 500;

@Injectable()
export class CadastrosService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MODULOS_VENDAVEIS) private readonly modulos: ModulosVendaveis,
  ) {}

  vendaveis(): ModulosVendaveis {
    return this.modulos;
  }

  // -------------------------------------------------------------------------
  // Planos
  // -------------------------------------------------------------------------

  async listPlans(ator: Ator): Promise<Plano[]> {
    return withTenantTransaction(this.db, ator.companyId, (tx) => this.planos(tx), ator.userId);
  }

  async createPlan(ator: Ator, entrada: CreatePlanInput): Promise<Plano> {
    this.exigirModulosInstalados(entrada.modules);
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [criado] = await escopo
          .insertInto(plans, { ...entrada, createdBy: ator.userId })
          .returning({ id: plans.id });
        await this.auditar(tx, ator, "central.plan.create", "central_plan", criado!.id, entrada);
        return this.umPlano(tx, criado!.id);
      },
      ator.userId,
    );
  }

  async updatePlan(ator: Ator, id: string, entrada: UpdatePlanInput): Promise<Plano> {
    if (entrada.modules) this.exigirModulosInstalados(entrada.modules);
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const atual = await this.umPlano(tx, id);
        // A regra do emissor vale tambem na edicao, com o que fica DEPOIS dela:
        // trocar so a edicao de um plano perpetuo para Starter criaria o plano
        // que o cadastro recusa. O CHECK do banco pegaria; aqui a frase e certa.
        const edicao = entrada.edition ?? atual.edition;
        const modelo = entrada.billingModel ?? atual.billingModel;
        if (modelo === "perpetual" && edicao !== "business" && edicao !== "enterprise") {
          throw new BadRequestException("Licença perpétua só nas edições Business e Enterprise.");
        }
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await escopo.update(plans, { ...entrada, updatedBy: ator.userId }, eq(plans.id, id));
        await this.auditar(tx, ator, "central.plan.update", "central_plan", id, entrada);
        return this.umPlano(tx, id);
      },
      ator.userId,
    );
  }

  private exigirModulosInstalados(ids: readonly string[]): void {
    const existentes = new Set(this.modulos.map((m) => m.id));
    const faltam = ids.filter((id) => !existentes.has(id));
    if (faltam.length > 0) {
      throw new BadRequestException(`Módulo inexistente nesta versão: ${faltam.join(", ")}.`);
    }
  }

  private async planos(tx: Tx, id?: string): Promise<Plano[]> {
    const contagem = sql<number>`(
      SELECT count(*)::int FROM central_installations i
       WHERE i.company_id = ${plans.companyId} AND i.plan_id = ${plans.id}
    )`;
    const linhas = await tx
      .select({
        id: plans.id,
        name: plans.name,
        edition: plans.edition,
        billingModel: plans.billingModel,
        modules: plans.modules,
        maxUsers: plans.maxUsers,
        maxBranches: plans.maxBranches,
        maxCompanies: plans.maxCompanies,
        price: plans.price,
        termMonths: plans.termMonths,
        graceDays: plans.graceDays,
        isActive: plans.isActive,
        installationCount: contagem,
      })
      .from(plans)
      .where(id ? eq(plans.id, id) : undefined)
      .orderBy(desc(plans.isActive), asc(plans.name));
    return linhas.map((l) => ({ ...l, billingModel: l.billingModel as ModeloDeCobranca }));
  }

  async umPlano(tx: Tx, id: string): Promise<Plano> {
    const [plano] = await this.planos(tx, id);
    if (!plano) throw new NotFoundException("Plano não encontrado.");
    return plano;
  }

  // -------------------------------------------------------------------------
  // Clientes
  // -------------------------------------------------------------------------

  async listClients(
    ator: Ator,
    consulta: ListClientsQuery,
  ): Promise<{ items: ClienteResumo[]; truncated: boolean }> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const hoje = hojeNoFuso();
        const termo = consulta.search ? `%${consulta.search.replace(/[%_\\]/g, "\\$&")}%` : null;
        const aberto = sql<string>`coalesce((
          SELECT sum(c.amount) FROM central_charges c
           WHERE c.company_id = ${clients.companyId} AND c.client_id = ${clients.id}
             AND c.paid_on IS NULL AND c.canceled_at IS NULL
        ), 0)::text`;
        const vencido = sql<string>`coalesce((
          SELECT sum(c.amount) FROM central_charges c
           WHERE c.company_id = ${clients.companyId} AND c.client_id = ${clients.id}
             AND c.paid_on IS NULL AND c.canceled_at IS NULL AND c.due_date < ${hoje}::date
        ), 0)::text`;
        const maquinas = sql<number>`(
          SELECT count(*)::int FROM central_installations i
           WHERE i.company_id = ${clients.companyId} AND i.client_id = ${clients.id}
        )`;
        const linhas = await tx
          .select({
            id: clients.id,
            name: clients.name,
            document: clients.document,
            phone: clients.phone,
            isActive: clients.isActive,
            installationCount: maquinas,
            openAmount: aberto,
            overdueAmount: vencido,
          })
          .from(clients)
          .where(
            and(
              consulta.includeInactive ? undefined : eq(clients.isActive, true),
              termo ? or(ilike(clients.name, termo), ilike(clients.document, termo)) : undefined,
            ),
          )
          .orderBy(asc(clients.name))
          .limit(TETO_DA_LISTA + 1);
        return {
          items: linhas.slice(0, TETO_DA_LISTA),
          truncated: linhas.length > TETO_DA_LISTA,
        };
      },
      ator.userId,
    );
  }

  async getClient(ator: Ator, id: string): Promise<ClienteDetalhe> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [cliente] = await tx.select().from(clients).where(eq(clients.id, id));
        if (!cliente) throw new NotFoundException("Cliente não encontrado.");
        return {
          id: cliente.id,
          name: cliente.name,
          document: cliente.document,
          phone: cliente.phone,
          email: cliente.email,
          notes: cliente.notes,
          isActive: cliente.isActive,
          installations: await this.instalacoes(tx, eq(installations.clientId, id)),
          charges: await cobrancas(tx, { clientId: id }),
        };
      },
      ator.userId,
    );
  }

  async createClient(ator: Ator, entrada: CreateClientInput): Promise<ClienteDetalhe> {
    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [criado] = await escopo
          .insertInto(clients, { ...entrada, createdBy: ator.userId })
          .returning({ id: clients.id });
        await this.auditar(tx, ator, "central.client.create", "central_client", criado!.id, {
          name: entrada.name,
        });
        return criado!.id;
      },
      ator.userId,
    );
    return this.getClient(ator, id);
  }

  async updateClient(ator: Ator, id: string, entrada: UpdateClientInput): Promise<ClienteDetalhe> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const alterados = await escopo
          .update(clients, { ...entrada, updatedBy: ator.userId }, eq(clients.id, id))
          .returning({ id: clients.id });
        if (alterados.length === 0) throw new NotFoundException("Cliente não encontrado.");
        await this.auditar(tx, ator, "central.client.update", "central_client", id, entrada);
      },
      ator.userId,
    );
    return this.getClient(ator, id);
  }

  // -------------------------------------------------------------------------
  // Instalacoes
  // -------------------------------------------------------------------------

  async getInstallation(ator: Ator, id: string): Promise<InstalacaoDetalhe> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) => this.umaInstalacao(tx, id),
      ator.userId,
    );
  }

  async umaInstalacao(tx: Tx, id: string): Promise<InstalacaoDetalhe> {
    const [resumo] = await this.instalacoes(tx, eq(installations.id, id));
    if (!resumo) throw new NotFoundException("Instalação não encontrada.");
    const [extra] = await tx
      .select({
        notes: installations.notes,
        clientId: clients.id,
        clientName: clients.name,
        clientDocument: clients.document,
      })
      .from(installations)
      .innerJoin(
        clients,
        and(eq(clients.companyId, installations.companyId), eq(clients.id, installations.clientId)),
      )
      .where(eq(installations.id, id));
    return {
      ...resumo,
      notes: extra!.notes,
      client: { id: extra!.clientId, name: extra!.clientName, document: extra!.clientDocument },
      licenses: await historico(tx, id),
      charges: await cobrancas(tx, { installationId: id }),
    };
  }

  async createInstallation(
    ator: Ator,
    entrada: CreateInstallationInput,
  ): Promise<InstalacaoDetalhe> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [criada] = await escopo
          .insertInto(installations, { ...entrada, createdBy: ator.userId })
          .returning({ id: installations.id })
          .catch((erro: unknown) => {
            if (violouUnicidade(erro)) {
              throw new ConflictException(
                `O código ${entrada.code} já está cadastrado. Abra a ficha dele para renovar.`,
              );
            }
            throw erro;
          });
        await this.auditar(
          tx,
          ator,
          "central.installation.create",
          "central_installation",
          criada!.id,
          { code: entrada.code, clientId: entrada.clientId },
        );
        return this.umaInstalacao(tx, criada!.id);
      },
      ator.userId,
    );
  }

  async updateInstallation(
    ator: Ator,
    id: string,
    entrada: UpdateInstallationInput,
  ): Promise<InstalacaoDetalhe> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const alterados = await escopo
          .update(installations, { ...entrada, updatedBy: ator.userId }, eq(installations.id, id))
          .returning({ id: installations.id });
        if (alterados.length === 0) throw new NotFoundException("Instalação não encontrada.");
        await this.auditar(
          tx,
          ator,
          "central.installation.update",
          "central_installation",
          id,
          entrada,
        );
        return this.umaInstalacao(tx, id);
      },
      ator.userId,
    );
  }

  /** Instalacoes com a ULTIMA licenca de cada uma, numa consulta so. */
  async instalacoes(tx: Tx, filtro: ReturnType<typeof eq>): Promise<InstalacaoResumo[]> {
    const linhas = await tx
      .select({
        id: installations.id,
        code: installations.code,
        label: installations.label,
        planId: installations.planId,
        planName: plans.name,
        isActive: installations.isActive,
      })
      .from(installations)
      .leftJoin(
        plans,
        and(eq(plans.companyId, installations.companyId), eq(plans.id, installations.planId)),
      )
      .where(filtro)
      .orderBy(desc(installations.isActive), asc(installations.code));
    if (linhas.length === 0) return [];

    const ultimas = await ultimasLicencas(
      tx,
      linhas.map((l) => l.id),
    );
    const agora = new Date();
    return linhas.map((l) => {
      const ultima = ultimas.get(l.id) ?? null;
      return {
        ...l,
        lastLicense: ultima,
        situation: situacaoDaInstalacao(
          ultima
            ? {
                billingModel: ultima.billingModel,
                validUntil: ultima.validUntil ? new Date(ultima.validUntil) : null,
                perpetualSince: null,
                maintenanceUntil: null,
                graceDays: ultima.graceDays,
              }
            : null,
          agora,
        ),
      };
    });
  }

  private async auditar(
    tx: Tx,
    ator: Ator,
    action: string,
    entityType: string,
    entityId: string,
    after: unknown,
  ): Promise<void> {
    await recordAudit(tx, {
      companyId: ator.companyId,
      userId: ator.userId,
      action,
      entityType,
      entityId,
      after,
      ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
      ...(ator.userAgent ? { userAgent: ator.userAgent } : {}),
    });
  }
}

// ---------------------------------------------------------------------------
// Leituras compartilhadas com os outros servicos da Central.
// ---------------------------------------------------------------------------

const colunasDaLicenca = {
  id: licenses.id,
  installationId: licenses.installationId,
  licenseId: licenses.licenseId,
  edition: licenses.edition,
  billingModel: licenses.billingModel,
  modules: licenses.modules,
  validUntil: licenses.validUntil,
  perpetualSince: licenses.perpetualSince,
  maintenanceUntil: licenses.maintenanceUntil,
  graceDays: sql<number | null>`(${licenses.payload}->>'grace_days')::int`,
  issuedAt: licenses.issuedAt,
  planName: plans.name,
};

type LinhaDeLicenca = {
  id: string;
  installationId: string;
  licenseId: string | null;
  edition: string | null;
  billingModel: string | null;
  modules: string[] | null;
  validUntil: Date | null;
  perpetualSince: Date | null;
  maintenanceUntil: Date | null;
  graceDays: number | null;
  issuedAt: Date | null;
  planName: string | null;
};

function comoResumo(l: LinhaDeLicenca): ResumoDeLicenca {
  // As colunas sao NOT NULL no banco, preenchidas pelo gatilho; o tipo do
  // Drizzle as ve anulaveis so porque a aplicacao nao as escreve.
  return {
    id: l.id,
    licenseId: l.licenseId!,
    edition: l.edition!,
    billingModel: l.billingModel as ModeloDeCobranca,
    modules: l.modules ?? [],
    validUntil: l.validUntil?.toISOString() ?? null,
    perpetualSince: l.perpetualSince?.toISOString() ?? null,
    maintenanceUntil: l.maintenanceUntil?.toISOString() ?? null,
    graceDays: l.graceDays,
    issuedAt: l.issuedAt!.toISOString(),
    planName: l.planName,
  };
}

export async function historico(tx: Tx, installationId: string): Promise<ResumoDeLicenca[]> {
  const linhas = await tx
    .select(colunasDaLicenca)
    .from(licenses)
    .leftJoin(plans, and(eq(plans.companyId, licenses.companyId), eq(plans.id, licenses.planId)))
    .where(eq(licenses.installationId, installationId))
    .orderBy(desc(licenses.issuedAt), desc(licenses.createdAt));
  return linhas.map(comoResumo);
}

async function ultimasLicencas(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, ResumoDeLicenca>> {
  const linhas = await tx
    .selectDistinctOn([licenses.installationId], colunasDaLicenca)
    .from(licenses)
    .leftJoin(plans, and(eq(plans.companyId, licenses.companyId), eq(plans.id, licenses.planId)))
    .where(sql`${licenses.installationId} IN ${ids}`)
    .orderBy(licenses.installationId, desc(licenses.issuedAt), desc(licenses.createdAt));
  return new Map(linhas.map((l) => [l.installationId, comoResumo(l)]));
}

export interface FiltroDeCobranca {
  readonly clientId?: string;
  readonly installationId?: string;
  readonly status?: SituacaoDaCobranca;
  readonly id?: string;
}

export async function cobrancas(tx: Tx, filtro: FiltroDeCobranca): Promise<Cobranca[]> {
  const hoje = hojeNoFuso();
  const situacao = {
    paid: sql`${charges.paidOn} IS NOT NULL`,
    canceled: sql`${charges.canceledAt} IS NOT NULL`,
    overdue: sql`${charges.paidOn} IS NULL AND ${charges.canceledAt} IS NULL
                 AND ${charges.dueDate} < ${hoje}::date`,
    open: sql`${charges.paidOn} IS NULL AND ${charges.canceledAt} IS NULL
              AND ${charges.dueDate} >= ${hoje}::date`,
  } as const;
  const linhas = await tx
    .select({
      id: charges.id,
      clientId: charges.clientId,
      clientName: clients.name,
      installationId: charges.installationId,
      installationCode: installations.code,
      description: charges.description,
      amount: charges.amount,
      dueDate: charges.dueDate,
      paidOn: charges.paidOn,
      paidAmount: charges.paidAmount,
      paymentMethod: charges.paymentMethod,
      canceledAt: charges.canceledAt,
      cancelReason: charges.cancelReason,
      notes: charges.notes,
    })
    .from(charges)
    .innerJoin(
      clients,
      and(eq(clients.companyId, charges.companyId), eq(clients.id, charges.clientId)),
    )
    .leftJoin(
      installations,
      and(
        eq(installations.companyId, charges.companyId),
        eq(installations.id, charges.installationId),
      ),
    )
    .where(
      and(
        filtro.id ? eq(charges.id, filtro.id) : undefined,
        filtro.clientId ? eq(charges.clientId, filtro.clientId) : undefined,
        filtro.installationId ? eq(charges.installationId, filtro.installationId) : undefined,
        filtro.status ? situacao[filtro.status] : undefined,
      ),
    )
    .orderBy(desc(charges.dueDate), desc(charges.createdAt));
  return linhas.map((l) => ({
    ...l,
    canceledAt: l.canceledAt?.toISOString() ?? null,
    status: situacaoDaCobranca(
      { paidOn: l.paidOn, canceledAt: l.canceledAt, dueDate: l.dueDate },
      hoje,
    ),
  }));
}
