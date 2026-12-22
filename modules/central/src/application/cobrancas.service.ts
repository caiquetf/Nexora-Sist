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
  motivoDoBanco,
  recordAudit,
  withTenantTransaction,
  type Database,
} from "@nexora/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type {
  CancelChargeInput,
  CreateChargeInput,
  ListChargesQuery,
  PayChargeInput,
} from "../api/central.dto.js";
import { DIAS_DE_AVISO } from "../domain/licenca.js";
import { charges } from "../schema/central.js";
import {
  CadastrosService,
  cobrancas,
  hojeNoFuso,
  type Ator,
  type Cobranca,
  type InstalacaoResumo,
  type Tx,
} from "./cadastros.service.js";
import { clients, installations } from "../schema/central.js";

export interface Painel {
  readonly activeClients: number;
  readonly installations: Readonly<Record<InstalacaoResumo["situation"], number>>;
  readonly openAmount: string;
  readonly overdueAmount: string;
  readonly overdueCount: number;
  readonly receivedThisMonth: string;
  /** Assinaturas que vencem nos proximos dias, e as que ja estao vencidas. */
  readonly attention: readonly (InstalacaoResumo & {
    readonly clientId: string;
    readonly clientName: string;
  })[];
  readonly overdueCharges: readonly Cobranca[];
}

@Injectable()
export class CobrancasService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly cadastros: CadastrosService,
  ) {}

  async list(ator: Ator, consulta: ListChargesQuery): Promise<Cobranca[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        cobrancas(tx, {
          ...(consulta.clientId ? { clientId: consulta.clientId } : {}),
          ...(consulta.status ? { status: consulta.status } : {}),
        }),
      ator.userId,
    );
  }

  async create(ator: Ator, entrada: CreateChargeInput): Promise<Cobranca> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [criada] = await escopo
          .insertInto(charges, { ...entrada, createdBy: ator.userId })
          .returning({ id: charges.id })
          .catch((erro: unknown) => {
            // A chave composta recusa instalacao de OUTRO cliente: a frase diz
            // isso, e nao "violacao de chave estrangeira".
            if (
              /central_charges_instalacao_fk|central_charges_cliente_fk/.test(motivoDoBanco(erro))
            ) {
              throw new BadRequestException("Esta instalação não é deste cliente.");
            }
            throw erro;
          });
        await this.auditar(tx, ator, "central.charge.create", criada!.id, entrada);
        return this.uma(tx, criada!.id);
      },
      ator.userId,
    );
  }

  /**
   * Dar baixa. So em cobranca aberta: pagar duas vezes a mesma conta faria o
   * "recebido no mes" contar dinheiro que nao entrou.
   */
  async pay(ator: Ator, id: string, entrada: PayChargeInput): Promise<Cobranca> {
    return this.mudar(ator, id, "central.charge.pay", entrada, (tx) =>
      new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId })
        .update(
          charges,
          { ...entrada, updatedBy: ator.userId },
          and(eq(charges.id, id), isNull(charges.paidOn), isNull(charges.canceledAt)),
        )
        .returning({ id: charges.id }),
    );
  }

  /** Desfazer uma baixa lancada por engano. */
  async undoPayment(ator: Ator, id: string): Promise<Cobranca> {
    return this.mudar(ator, id, "central.charge.unpay", {}, (tx) =>
      new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId })
        .update(
          charges,
          { paidOn: null, paidAmount: null, paymentMethod: null, updatedBy: ator.userId },
          and(eq(charges.id, id), sql`${charges.paidOn} IS NOT NULL`),
        )
        .returning({ id: charges.id }),
    );
  }

  /** Cancelar com motivo. Cobranca paga nao se cancela: desfaz-se a baixa antes. */
  async cancel(ator: Ator, id: string, entrada: CancelChargeInput): Promise<Cobranca> {
    return this.mudar(ator, id, "central.charge.cancel", entrada, (tx) =>
      new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId })
        .update(
          charges,
          { canceledAt: new Date(), cancelReason: entrada.reason, updatedBy: ator.userId },
          and(eq(charges.id, id), isNull(charges.paidOn), isNull(charges.canceledAt)),
        )
        .returning({ id: charges.id }),
    );
  }

  async painel(ator: Ator): Promise<Painel> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const hoje = hojeNoFuso();
        const inicioDoMes = `${hoje.slice(0, 7)}-01`;
        const [totais] = await tx
          .execute<{
            clientes: number;
            aberto: string;
            vencido: string;
            vencidas: number;
            recebido: string;
          }>(
            sql`
          SELECT
            (SELECT count(*)::int FROM central_clients WHERE is_active) AS clientes,
            coalesce(sum(amount) FILTER (WHERE paid_on IS NULL AND canceled_at IS NULL), 0)::text
              AS aberto,
            coalesce(sum(amount) FILTER (
              WHERE paid_on IS NULL AND canceled_at IS NULL AND due_date < ${hoje}::date
            ), 0)::text AS vencido,
            (count(*) FILTER (
              WHERE paid_on IS NULL AND canceled_at IS NULL AND due_date < ${hoje}::date
            ))::int AS vencidas,
            coalesce(sum(paid_amount) FILTER (
              WHERE paid_on >= ${inicioDoMes}::date AND paid_on <= ${hoje}::date
            ), 0)::text AS recebido
          FROM central_charges
        `,
          )
          .then((r) => r.rows);

        const maquinas = await this.cadastros.instalacoes(tx, eq(installations.isActive, true));
        const contagem = {
          unlicensed: 0,
          perpetual: 0,
          active: 0,
          expiring: 0,
          grace: 0,
          expired: 0,
        };
        for (const m of maquinas) contagem[m.situation] += 1;

        const precisam = maquinas.filter((m) =>
          ["expiring", "grace", "expired", "unlicensed"].includes(m.situation),
        );
        const donos = precisam.length
          ? await tx
              .select({ id: installations.id, clientId: clients.id, clientName: clients.name })
              .from(installations)
              .innerJoin(
                clients,
                and(
                  eq(clients.companyId, installations.companyId),
                  eq(clients.id, installations.clientId),
                ),
              )
              .where(sql`${installations.id} IN ${precisam.map((m) => m.id)}`)
          : [];
        const dono = new Map(donos.map((d) => [d.id, d]));
        const ordem = { expired: 0, grace: 1, expiring: 2, unlicensed: 3 } as Record<
          string,
          number
        >;

        return {
          activeClients: totais?.clientes ?? 0,
          installations: contagem,
          openAmount: totais?.aberto ?? "0",
          overdueAmount: totais?.vencido ?? "0",
          overdueCount: totais?.vencidas ?? 0,
          receivedThisMonth: totais?.recebido ?? "0",
          attention: precisam
            .map((m) => ({
              ...m,
              clientId: dono.get(m.id)!.clientId,
              clientName: dono.get(m.id)!.clientName,
            }))
            .sort(
              (a, b) =>
                ordem[a.situation]! - ordem[b.situation]! ||
                (a.lastLicense?.validUntil ?? "").localeCompare(b.lastLicense?.validUntil ?? ""),
            ),
          overdueCharges: await cobrancas(tx, { status: "overdue" }),
        };
      },
      ator.userId,
    );
  }

  private async mudar(
    ator: Ator,
    id: string,
    acao: string,
    depois: unknown,
    escrever: (tx: Tx) => Promise<{ id: string }[]>,
  ): Promise<Cobranca> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const alteradas = await escrever(tx);
        if (alteradas.length === 0) {
          const [existe] = await cobrancas(tx, { id });
          if (!existe) throw new NotFoundException("Cobrança não encontrada.");
          const frases: Record<string, string> = {
            paid: "Esta cobrança já está paga.",
            canceled: "Esta cobrança está cancelada.",
            open: "Esta cobrança ainda não foi paga.",
            overdue: "Esta cobrança ainda não foi paga.",
          };
          throw new ConflictException(frases[existe.status]);
        }
        await this.auditar(tx, ator, acao, id, depois);
        return this.uma(tx, id);
      },
      ator.userId,
    );
  }

  private async uma(tx: Tx, id: string): Promise<Cobranca> {
    const [cobranca] = await cobrancas(tx, { id });
    if (!cobranca) throw new NotFoundException("Cobrança não encontrada.");
    return cobranca;
  }

  private async auditar(tx: Tx, ator: Ator, action: string, id: string, after: unknown) {
    await recordAudit(tx, {
      companyId: ator.companyId,
      userId: ator.userId,
      action,
      entityType: "central_charge",
      entityId: id,
      after,
      ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
      ...(ator.userAgent ? { userAgent: ator.userAgent } : {}),
    });
  }
}

export { DIAS_DE_AVISO };
