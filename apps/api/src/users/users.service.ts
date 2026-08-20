import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  CreateUserInput,
  ListUsersQuery,
  UpdateUserInput,
  UserPage,
  UserSeats,
  UserSummary,
} from "@nexora/contracts";
import {
  branches,
  hashPassword,
  recordAudit,
  userBranchAccess,
  userCompanyAccess,
  users,
  withTenantTransaction,
  type Database,
  type Executor,
  type Role,
} from "@nexora/core";
import { and, count, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { DATABASE } from "../persistence/database.module";
import { LicenseService } from "../licensing/license.service";

/**
 * Usuarios e o acesso deles a esta empresa.
 *
 * `users` e `user_company_access` ficam FORA da Row Level Security, por uma
 * razao documentada no 0001: sao lidas antes de existir empresa resolvida - o
 * login procura por e-mail sem saber a empresa, e o vinculo e justamente o que
 * RESOLVE qual empresa a pessoa alcanca. A consequencia e que o isolamento aqui
 * e da APLICACAO, e nao ha segunda barreira para pegar um esquecimento: toda
 * consulta deste arquivo cruza com `user_company_access` pela empresa do
 * contexto, sem excecao.
 */
@Injectable()
export class UsersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly license: LicenseService,
  ) {}

  /**
   * Assentos ocupados e o teto da licenca.
   *
   * Conta usuarios ativos da INSTALACAO, e nao da empresa: a licenca e da
   * instalacao, e contar por empresa deixaria uma instalacao de tres empresas
   * com o triplo do teto contratado.
   */
  async seats(): Promise<UserSeats> {
    const [linha] = await this.db
      .select({ total: count() })
      .from(users)
      .where(and(eq(users.isActive, true), isNull(users.deletedAt)));

    return {
      used: linha?.total ?? 0,
      limit: this.license.capabilities().limits.users,
    };
  }

  async list(companyId: string, query: ListUsersQuery): Promise<UserPage> {
    const filtros = [eq(userCompanyAccess.companyId, companyId), isNull(users.deletedAt)];
    if (!query.includeInactive) {
      filtros.push(eq(users.isActive, true), eq(userCompanyAccess.isActive, true));
    }
    if (query.search) {
      const alvo = `%${query.search}%`;
      const busca = or(ilike(users.name, alvo), ilike(users.email, alvo));
      if (busca) filtros.push(busca);
    }
    const onde = and(...filtros);

    const [total] = await this.db
      .select({ total: count() })
      .from(users)
      .innerJoin(userCompanyAccess, eq(userCompanyAccess.userId, users.id))
      .where(onde);

    const linhas = await this.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: userCompanyAccess.role,
        userActive: users.isActive,
        linkActive: userCompanyAccess.isActive,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .innerJoin(userCompanyAccess, eq(userCompanyAccess.userId, users.id))
      .where(onde)
      .orderBy(desc(users.isActive), users.name)
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const vinculos = await this.branchLinks(
      companyId,
      linhas.map((l) => l.id),
    );

    return {
      items: linhas.map((l): UserSummary => ({
        id: l.id,
        email: l.email,
        name: l.name,
        role: l.role,
        isActive: l.userActive && l.linkActive,
        lastLoginAt: l.lastLoginAt?.toISOString() ?? null,
        branchIds: vinculos.get(l.id) ?? [],
      })),
      total: total?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Um usuario desta empresa.
   *
   * Existe para a tela de edicao carregar o registro sem varrer a listagem
   * inteira atras dele. Cruza com `user_company_access` pela empresa do
   * contexto, como todo o resto deste arquivo: quem nao tem vinculo aqui nao
   * existe aqui, e a resposta e 404 - dizer "existe, mas voce nao pode"
   * confirmaria a conta de outra empresa a quem apenas chutou o identificador.
   */
  async get(companyId: string, userId: string): Promise<UserSummary> {
    const [linha] = await this.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: userCompanyAccess.role,
        userActive: users.isActive,
        linkActive: userCompanyAccess.isActive,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .innerJoin(
        userCompanyAccess,
        and(eq(userCompanyAccess.userId, users.id), eq(userCompanyAccess.companyId, companyId)),
      )
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);

    if (!linha) throw new NotFoundException("Usuario nao encontrado nesta empresa.");

    const vinculos = await this.branchLinks(companyId, [linha.id]);
    return {
      id: linha.id,
      email: linha.email,
      name: linha.name,
      role: linha.role,
      isActive: linha.userActive && linha.linkActive,
      lastLoginAt: linha.lastLoginAt?.toISOString() ?? null,
      branchIds: vinculos.get(linha.id) ?? [],
    };
  }

  /**
   * Filiais que cada usuario alcanca NESTA empresa.
   *
   * O cruzamento com `branches` e por empresa, e nao apenas por usuario: um
   * vinculo de filial de outra empresa nao pode aparecer aqui - foi exatamente
   * esse cruzamento faltando que esvaziava a lista de filiais na revisao passada.
   */
  private async branchLinks(
    companyId: string,
    userIds: readonly string[],
    executor?: Executor,
  ): Promise<Map<string, string[]>> {
    if (userIds.length === 0) return new Map();

    const consultar = (tx: Executor) =>
      tx
        .select({ userId: userBranchAccess.userId, branchId: userBranchAccess.branchId })
        .from(userBranchAccess)
        .innerJoin(branches, eq(branches.id, userBranchAccess.branchId))
        .where(
          and(inArray(userBranchAccess.userId, [...userIds]), eq(branches.companyId, companyId)),
        );

    // Dentro de uma transacao aberta, le POR ELA. Abrir a propria pegaria outra
    // conexao do pool, que nao enxerga escrita ainda nao commitada: o `PATCH`
    // respondia com a lista de filiais ANTERIOR a atualizacao que ele mesmo
    // acabara de fazer - e a tela mostrava o estado antigo como se fosse o novo.
    const linhas = executor
      ? await (async () => {
          // `branches` tem RLS; o escopo precisa estar publicado nesta transacao.
          await executor.execute(sql`SELECT set_config('app.company_id', ${companyId}, true)`);
          return consultar(executor);
        })()
      : await withTenantTransaction(this.db, companyId, consultar);

    const mapa = new Map<string, string[]>();
    for (const linha of linhas) {
      const atual = mapa.get(linha.userId) ?? [];
      atual.push(linha.branchId);
      mapa.set(linha.userId, atual);
    }
    return mapa;
  }

  async create(
    companyId: string,
    actorId: string,
    input: CreateUserInput,
    meta: { ipAddress?: string | undefined },
  ): Promise<UserSummary> {
    await this.assertBranchesBelong(companyId, input.branchIds);
    const passwordHash = await hashPassword(input.password);

    return this.db.transaction(async (tx) => {
      // Usuario existente da instalacao ganha VINCULO com esta empresa, em vez
      // de virar um segundo cadastro: e-mail e unico na instalacao, e duplicar a
      // pessoa criaria duas senhas para o mesmo ser humano.
      const [existente] = await tx
        .select()
        .from(users)
        .where(eq(users.email, input.email))
        .limit(1);

      // O teto da licenca conta usuarios ATIVOS da instalacao, e so um cadastro
      // novo consome assento. Vincular alguem que ja trabalha aqui a uma
      // segunda empresa nao cria usuario nenhum - conferir o teto antes de
      // saber disso bloqueava, numa instalacao no limite, o contador que
      // atende tres lojas da mesma rede. E NUNCA se desativa ninguem para
      // abrir espaco (LICENSING.md 7).
      if (!existente) {
        const assentos = await this.seats();
        if (assentos.limit !== null && assentos.used >= assentos.limit) {
          throw new BadRequestException(
            `A licenca permite ${assentos.limit} usuario(s) ativo(s), e a instalacao ja tem ` +
              `${assentos.used}. Desative um usuario que nao usa mais o sistema, ou amplie a ` +
              "licenca. Nenhum usuario existente sera desativado automaticamente.",
          );
        }
      }

      let userId: string;
      if (existente) {
        if (existente.deletedAt) {
          throw new ConflictException(
            "Ja existe um usuario removido com este e-mail. Restaure-o em vez de criar outro.",
          );
        }
        const [vinculo] = await tx
          .select()
          .from(userCompanyAccess)
          .where(
            and(
              eq(userCompanyAccess.userId, existente.id),
              eq(userCompanyAccess.companyId, companyId),
            ),
          )
          .limit(1);
        if (vinculo) throw new ConflictException("Este usuario ja tem acesso a esta empresa.");
        userId = existente.id;
      } else {
        const [criado] = await tx
          .insert(users)
          .values({
            email: input.email,
            name: input.name,
            passwordHash,
            sessionNonce: uuidv7(),
            createdBy: actorId,
          })
          .returning();
        userId = criado!.id;
      }

      await tx.insert(userCompanyAccess).values({
        userId,
        companyId,
        role: input.role as Role,
        createdBy: actorId,
      });

      await this.replaceBranchLinks(tx, companyId, userId, input.branchIds, actorId);

      await recordAudit(tx, {
        companyId,
        userId: actorId,
        action: "core.user.create",
        entityType: "user",
        entityId: userId,
        after: { email: input.email, name: input.name, role: input.role },
        ipAddress: meta.ipAddress,
      });

      return {
        id: userId,
        email: input.email,
        name: input.name,
        role: input.role,
        isActive: true,
        lastLoginAt: null,
        branchIds: input.branchIds,
      };
    });
  }

  async update(
    companyId: string,
    actorId: string,
    userId: string,
    input: UpdateUserInput,
    meta: { ipAddress?: string | undefined },
  ): Promise<UserSummary> {
    if (input.branchIds) await this.assertBranchesBelong(companyId, input.branchIds);

    return this.db.transaction(async (tx) => {
      const [antes] = await tx
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          isActive: users.isActive,
          role: userCompanyAccess.role,
          linkActive: userCompanyAccess.isActive,
          lastLoginAt: users.lastLoginAt,
        })
        .from(users)
        .innerJoin(
          userCompanyAccess,
          and(eq(userCompanyAccess.userId, users.id), eq(userCompanyAccess.companyId, companyId)),
        )
        .where(and(eq(users.id, userId), isNull(users.deletedAt)))
        .limit(1);

      // Sem vinculo com ESTA empresa a pessoa nao existe aqui: 404, e nao 403.
      // Dizer "existe, mas voce nao pode" confirmaria a existencia de uma conta
      // de outra empresa a quem apenas chutou o identificador.
      if (!antes) throw new NotFoundException("Usuario nao encontrado nesta empresa.");

      // Reativar consome assento, entao paga o mesmo teto de uma criacao.
      const reativando = input.isActive === true && !antes.isActive;
      if (reativando) {
        const assentos = await this.seats();
        if (assentos.limit !== null && assentos.used >= assentos.limit) {
          throw new BadRequestException(
            `A licenca permite ${assentos.limit} usuario(s) ativo(s), e a instalacao ja tem ` +
              `${assentos.used}. Reativar este usuario excederia o limite.`,
          );
        }
      }

      // Nada reconhecido para mudar: devolve o estado atual, sem trilha. A
      // auditoria registra o que aconteceu, e um PATCH vazio nao aconteceu.
      const mudancas =
        input.name !== undefined ||
        input.role !== undefined ||
        input.isActive !== undefined ||
        input.branchIds !== undefined;
      if (!mudancas) {
        const semMudanca = await this.branchLinks(companyId, [userId], tx);
        return {
          id: userId,
          email: antes.email,
          name: antes.name,
          role: antes.role,
          isActive: antes.isActive && antes.linkActive,
          lastLoginAt: antes.lastLoginAt?.toISOString() ?? null,
          branchIds: semMudanca.get(userId) ?? [],
        };
      }

      if (input.name !== undefined || input.isActive !== undefined) {
        await tx
          .update(users)
          .set({
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            // Desativar precisa valer AGORA, e nao quando o token expirar:
            // girar o nonce derruba toda sessao ja emitida.
            ...(input.isActive === false ? { sessionNonce: uuidv7() } : {}),
          })
          .where(eq(users.id, userId));
      }

      if (input.role !== undefined) {
        await tx
          .update(userCompanyAccess)
          .set({ role: input.role as Role })
          .where(
            and(eq(userCompanyAccess.userId, userId), eq(userCompanyAccess.companyId, companyId)),
          );
      }

      if (input.branchIds) {
        await this.replaceBranchLinks(tx, companyId, userId, input.branchIds, actorId);
      }

      await recordAudit(tx, {
        companyId,
        userId: actorId,
        action: "core.user.update",
        entityType: "user",
        entityId: userId,
        before: { name: antes.name, role: antes.role, isActive: antes.isActive },
        after: {
          name: input.name ?? antes.name,
          role: input.role ?? antes.role,
          isActive: input.isActive ?? antes.isActive,
        },
        ipAddress: meta.ipAddress,
      });

      const vinculos = await this.branchLinks(companyId, [userId], tx);
      return {
        id: userId,
        email: antes.email,
        name: input.name ?? antes.name,
        role: (input.role ?? antes.role) as Role,
        isActive: (input.isActive ?? antes.isActive) && antes.linkActive,
        lastLoginAt: antes.lastLoginAt?.toISOString() ?? null,
        branchIds: vinculos.get(userId) ?? [],
      };
    });
  }

  /**
   * As filiais informadas sao mesmo desta empresa?
   *
   * Sem esta conferencia, um identificador de filial de OUTRA empresa entraria
   * em `user_branch_access` - que nao tem `company_id` e portanto nao tem RLS
   * para recusa-lo. Seria dado de uma empresa referenciando outra, gravado por
   * um administrador que so precisou adivinhar um uuid.
   */
  private async assertBranchesBelong(
    companyId: string,
    branchIds: readonly string[],
  ): Promise<void> {
    if (branchIds.length === 0) return;

    const encontradas = await withTenantTransaction(this.db, companyId, (tx) =>
      tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.companyId, companyId), inArray(branches.id, [...branchIds]))),
    );

    const validas = new Set(encontradas.map((b) => b.id));
    const invalidas = branchIds.filter((id) => !validas.has(id));
    if (invalidas.length > 0) {
      throw new BadRequestException(
        `Filial(is) que nao pertencem a esta empresa: ${invalidas.join(", ")}`,
      );
    }
  }

  private async replaceBranchLinks(
    tx: Executor,
    companyId: string,
    userId: string,
    branchIds: readonly string[],
    actorId: string,
  ): Promise<void> {
    // Publica o escopo: `branches` tem RLS, e o `DELETE` abaixo cruza com ela.
    await tx.execute(sql`SELECT set_config('app.company_id', ${companyId}, true)`);

    // Apaga apenas os vinculos DESTA empresa: os de outra empresa continuam,
    // porque o acesso do usuario la nao e assunto desta tela.
    const daEmpresa = await tx
      .select({ id: userBranchAccess.id })
      .from(userBranchAccess)
      .innerJoin(branches, eq(branches.id, userBranchAccess.branchId))
      .where(and(eq(userBranchAccess.userId, userId), eq(branches.companyId, companyId)));

    if (daEmpresa.length > 0) {
      await tx.delete(userBranchAccess).where(
        inArray(
          userBranchAccess.id,
          daEmpresa.map((v) => v.id),
        ),
      );
    }

    if (branchIds.length > 0) {
      await tx
        .insert(userBranchAccess)
        .values(branchIds.map((branchId) => ({ userId, branchId, createdBy: actorId })));
    }
  }
}
