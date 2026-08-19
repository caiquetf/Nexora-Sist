import { randomBytes } from "node:crypto";
import { BadRequestException, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import {
  branches,
  companies,
  equalizeTiming,
  generateRefreshToken,
  hashPassword,
  hashToken,
  passwordResetTokens,
  recordAudit,
  refreshTokens,
  signAccessToken,
  userBranchAccess,
  userCompanyAccess,
  users,
  verifyPassword,
  withTenantTransaction,
  type Database,
  type Executor,
  type Role,
} from "@nexora/core";
import { and, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { loadEnv } from "../config/env";
import { DATABASE } from "../persistence/database.module";
import { KeysService } from "./keys.service";
import type { ChangePasswordInput, LoginInput } from "./auth.dto";

/**
 * Por quanto tempo um refresh token ja consumido continua no banco.
 *
 * E a janela em que a deteccao de reuso ainda funciona: apagar cedo demais
 * transformaria um token roubado reapresentado em "token desconhecido" - um 401
 * sem alarme, sem derrubar a familia e sem registro do incidente.
 */
const REUSE_DETECTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresInSeconds: number;
}

export interface CompanyOption {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
}

export interface BranchOption {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export interface RequestMeta {
  readonly ipAddress?: string | undefined;
  readonly userAgent?: string | undefined;
}

/**
 * Autenticacao: login, rotacao de sessao, troca e recuperacao de senha.
 *
 * Uma regra atravessa todo este servico: nenhuma resposta revela se um e-mail
 * existe. Login errado, e-mail inexistente e conta bloqueada devolvem a MESMA
 * mensagem, e o caminho do e-mail desconhecido paga o mesmo custo de CPU do
 * caminho normal - senao o cronometro enumera a base de usuarios
 * (SECURITY.md 4).
 */
@Injectable()
export class AuthService {
  private readonly env = loadEnv();

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly keys: KeysService,
  ) {}

  async login(
    input: LoginInput,
    meta: RequestMeta = {},
  ): Promise<SessionTokens | { companies: CompanyOption[] }> {
    const email = input.email.trim().toLowerCase();
    const [user] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);

    if (!user) {
      // Paga o custo do Argon2 mesmo sem usuario, para que os dois caminhos
      // levem o mesmo tempo.
      await equalizeTiming();
      await this.auditFailure(email, meta, "unknown_email");
      throw new UnauthorizedException("E-mail ou senha invalidos.");
    }

    const agora = new Date();
    if (user.lockedUntil && user.lockedUntil > agora) {
      await equalizeTiming();
      await this.auditFailure(email, meta, "locked", user.id);
      throw new UnauthorizedException("E-mail ou senha invalidos.");
    }

    // Bloqueio vencido zera o contador. Sem isto, o usuario legitimo que erra
    // uma vez depois de cumprir os quinze minutos e bloqueado de novo na hora,
    // porque o contador continuava em cinco - o castigo virava permanente na
    // pratica, que e exatamente o que o bloqueio temporario existe para evitar.
    const bloqueioVencido = user.lockedUntil !== null;

    const ok = await verifyPassword(input.password, user.passwordHash);
    if (!ok) {
      await this.registerFailedAttempt(user.id, bloqueioVencido);
      await this.auditFailure(email, meta, "wrong_password", user.id);
      throw new UnauthorizedException("E-mail ou senha invalidos.");
    }

    // Conta desativada responde igual: quem foi desligado nao precisa descobrir
    // que a conta existe, e quem sonda nao aprende nada.
    if (!user.isActive || user.deletedAt) {
      await this.auditFailure(email, meta, "inactive", user.id);
      throw new UnauthorizedException("E-mail ou senha invalidos.");
    }

    const options = await this.companiesFor(user.id);
    if (options.length === 0) {
      await this.auditFailure(email, meta, "no_company", user.id);
      throw new UnauthorizedException("Usuario sem acesso a nenhuma empresa ativa.");
    }

    const chosen = input.companyId
      ? options.find((c) => c.id === input.companyId)
      : options.length === 1
        ? options[0]
        : undefined;

    if (!chosen) {
      if (input.companyId) throw new UnauthorizedException("Sem acesso a esta empresa.");
      // Mais de uma empresa e nenhuma escolhida: devolve as opcoes, sem token.
      return { companies: options };
    }

    return this.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() })
        .where(eq(users.id, user.id));

      await this.purgeDeadTokens(tx, user.id);

      const tokens = await this.issueSession(tx, {
        userId: user.id,
        email: user.email,
        companyId: chosen.id,
        role: chosen.role,
        sessionNonce: user.sessionNonce,
        familyId: uuidv7(),
        meta,
      });

      await recordAudit(tx, {
        companyId: chosen.id,
        userId: user.id,
        action: "core.user.login",
        entityType: "user",
        entityId: user.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return tokens;
    });
  }

  /**
   * Troca o refresh token por um par novo.
   *
   * Rotacao com deteccao de reuso: um token so pode ser consumido uma vez. Se
   * um token ja consumido reaparecer, so ha duas explicacoes - copia roubada ou
   * cliente com bug - e nas duas a resposta certa e derrubar a FAMILIA inteira,
   * nao apenas aquele token. O atacante perde a sessao junto com a vitima, e a
   * vitima percebe porque precisa entrar de novo.
   */
  async refresh(token: string, meta: RequestMeta = {}): Promise<SessionTokens> {
    const tokenHash = hashToken(token);
    let reuseDetected: { familyId: string; userId: string } | null = null;

    try {
      return await this.db.transaction(async (tx) => {
        // FOR UPDATE serializa renovacoes concorrentes do MESMO token. Sem a
        // trava, duas requisicoes leem a linha ainda nao consumida e as duas
        // passam: um token roubado devolveria sessao viva, sem alarme de reuso
        // e sem derrubar a familia - exatamente o ataque que a deteccao existe
        // para pegar. Mesma classe de corrida ja resolvida na numeracao de
        // documentos.
        const [stored] = await tx
          .select()
          .from(refreshTokens)
          .where(eq(refreshTokens.tokenHash, tokenHash))
          .for("update")
          .limit(1);

        if (!stored) throw new UnauthorizedException("Sessao invalida.");

        // Familia ja revogada: a sessao morreu numa deteccao anterior. Recusa
        // sem novo alarme - registrar cada tentativa posterior encheria a
        // trilha de ecos do mesmo incidente.
        if (stored.revokedAt) throw new UnauthorizedException("Sessao invalida.");

        // Token JA CONSUMIDO reaparecendo: este e o sinal. So ha duas
        // explicacoes, copia roubada ou cliente com bug, e nas duas a familia
        // inteira cai.
        //
        // Marcado para tratar FORA desta transacao: revogar aqui e lancar em
        // seguida desfaria a propria revogacao, porque a excecao faz rollback -
        // e o atacante seguiria com a sessao que acreditamos ter derrubado.
        if (stored.consumedAt) {
          reuseDetected = stored;
          throw new UnauthorizedException("Sessao invalida.");
        }

        if (stored.expiresAt <= new Date()) throw new UnauthorizedException("Sessao expirada.");

        const [user] = await tx.select().from(users).where(eq(users.id, stored.userId)).limit(1);
        if (!user || !user.isActive) throw new UnauthorizedException("Sessao invalida.");

        // A empresa vem da SESSAO, nao da primeira da lista de acessos do
        // usuario. O acesso e reconferido a cada renovacao, e o papel relido:
        // quem foi removido da empresa perde a sessao no proximo refresh, e
        // quem foi rebaixado de admin para viewer renova ja como viewer.
        const options = await this.companiesFor(user.id, tx);
        const company = options.find((c) => c.id === stored.companyId);
        if (!company) throw new UnauthorizedException("Sem acesso a esta empresa.");

        await tx
          .update(refreshTokens)
          .set({ consumedAt: new Date() })
          .where(eq(refreshTokens.id, stored.id));

        return this.issueSession(tx, {
          userId: user.id,
          email: user.email,
          companyId: company.id,
          // O papel tambem e relido: um usuario rebaixado de admin para viewer
          // assume o papel novo na renovacao.
          role: company.role,
          sessionNonce: user.sessionNonce,
          familyId: stored.familyId,
          meta,
        });
      });
    } finally {
      // Transacao propria, ja fora da que foi revertida, para que a revogacao
      // e a trilha sobrevivam ao erro que as motivou.
      if (reuseDetected) await this.revokeFamily(reuseDetected, meta);
    }
  }

  /**
   * Derruba toda a familia de refresh tokens originada de um login.
   *
   * Chamada quando um token ja consumido reaparece. Nao ha como saber se quem
   * reapresentou foi o atacante ou a vitima, entao os dois perdem a sessao: e a
   * unica escolha que nao deixa o atacante dentro, e a vitima percebe porque
   * precisa entrar de novo.
   */
  private async revokeFamily(
    target: { familyId: string; userId: string },
    meta: RequestMeta,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.familyId, target.familyId), isNull(refreshTokens.revokedAt)));
      await recordAudit(tx, {
        userId: target.userId,
        action: "core.session.refresh_reuse_detected",
        entityType: "user",
        entityId: target.userId,
        outcome: "failure",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });
  }

  /**
   * Encerra a sessao.
   *
   * Gira o nonce do usuario, o que invalida na hora TODO token de acesso ja
   * emitido - inclusive os que ainda nao expiraram, e sem manter lista negra.
   */
  async logout(userId: string, meta: RequestMeta = {}): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.rotateSessionNonce(tx, userId);
      await recordAudit(tx, {
        userId,
        action: "core.user.logout",
        entityType: "user",
        entityId: userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });
  }

  async changePassword(
    userId: string,
    input: ChangePasswordInput,
    meta: RequestMeta = {},
  ): Promise<void> {
    const [user] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new UnauthorizedException("Sessao invalida.");

    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw new BadRequestException("Senha atual incorreta.");
    }

    const passwordHash = await hashPassword(input.newPassword);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
      // Trocar a senha derruba todas as sessoes: se a troca foi motivada por
      // suspeita de invasao, deixar a sessao do invasor viva anularia o gesto.
      await this.rotateSessionNonce(tx, userId);
      await recordAudit(tx, {
        userId,
        action: "core.user.password_change",
        entityType: "user",
        entityId: userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    });
  }

  /**
   * Inicia a recuperacao de senha.
   *
   * Devolve o token apenas para o chamador interno (o envio por e-mail chega na
   * Fase 4 junto com as notificacoes). A resposta HTTP e sempre a mesma, exista
   * ou nao o e-mail.
   */
  async requestPasswordReset(email: string): Promise<string | null> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email.trim().toLowerCase()))
      .limit(1);
    if (!user || !user.isActive) return null;

    const token = randomBytes(32).toString("base64url");
    await this.db.transaction(async (tx) => {
      // Pedir de novo invalida o pedido anterior. Sem isto, cada clique no
      // "esqueci minha senha" deixava mais um token valido circulando por
      // quinze minutos - inclusive os que foram parar na caixa de entrada
      // errada, ou que vazaram num encaminhamento.
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)));

      await tx.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      });
    });
    return token;
  }

  async confirmPasswordReset(token: string, newPassword: string): Promise<void> {
    const tokenHash = hashToken(token);
    const passwordHash = await hashPassword(newPassword);

    await this.db.transaction(async (tx) => {
      const [stored] = await tx
        .select()
        .from(passwordResetTokens)
        .where(eq(passwordResetTokens.tokenHash, tokenHash))
        .limit(1);

      if (!stored || stored.usedAt || stored.expiresAt <= new Date()) {
        throw new BadRequestException("Token invalido ou expirado.");
      }

      await tx
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(eq(passwordResetTokens.id, stored.id));
      await tx.update(users).set({ passwordHash }).where(eq(users.id, stored.userId));
      await this.rotateSessionNonce(tx, stored.userId);
      await recordAudit(tx, {
        userId: stored.userId,
        action: "core.user.password_reset",
        entityType: "user",
        entityId: stored.userId,
      });
    });
  }

  /**
   * Filiais desta empresa que o usuario alcanca.
   *
   * Ausencia de vinculo em `user_branch_access` significa acesso a TODAS as
   * filiais - o caso comum, e o que evita exigir manutencao de vinculo a cada
   * filial nova. Havendo ao menos um vinculo, o acesso passa a ser exatamente
   * o conjunto listado.
   */
  async branchesFor(userId: string, companyId: string): Promise<BranchOption[]> {
    // `branches` tem Row Level Security. Ler fora de uma transacao com escopo
    // devolveria zero linhas em producao e funcionaria em teste com
    // superusuario - o mesmo defeito que ja apareceu nas concessoes de
    // permissao. O teste `rls-coverage` existe para que a proxima ocorrencia
    // seja encontrada por maquina.
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const daEmpresa = await tx
        .select({ id: branches.id, code: branches.code, name: branches.name })
        .from(branches)
        .where(
          and(
            eq(branches.companyId, companyId),
            eq(branches.isActive, true),
            isNull(branches.deletedAt),
          ),
        );

      // O vinculo precisa ser cruzado com a EMPRESA, e nao apenas com o
      // usuario. Filtrar so por `userId` fazia um vinculo em qualquer empresa
      // esvaziar a lista de filiais em TODAS as outras: o usuario ficava sem
      // filial nenhuma na empresa B por ter um vinculo na empresa A, e o guard
      // entao negava qualquer filial que ele escolhesse.
      const vinculos = await tx
        .select({ branchId: userBranchAccess.branchId })
        .from(userBranchAccess)
        .innerJoin(branches, eq(branches.id, userBranchAccess.branchId))
        .where(and(eq(userBranchAccess.userId, userId), eq(branches.companyId, companyId)));

      // Sem vinculo NESTA empresa: acesso a todas as filiais dela.
      if (vinculos.length === 0) return daEmpresa;
      const permitidas = new Set(vinculos.map((v) => v.branchId));
      return daEmpresa.filter((b) => permitidas.has(b.id));
    });
  }

  /** Empresas ativas as quais o usuario tem acesso, com o papel em cada uma. */
  async companiesFor(userId: string, executor: Executor = this.db): Promise<CompanyOption[]> {
    const rows = await executor
      .select({
        id: companies.id,
        name: companies.legalName,
        role: userCompanyAccess.role,
      })
      .from(userCompanyAccess)
      .innerJoin(companies, eq(companies.id, userCompanyAccess.companyId))
      .where(
        and(
          eq(userCompanyAccess.userId, userId),
          eq(userCompanyAccess.isActive, true),
          eq(companies.isActive, true),
          isNull(companies.deletedAt),
        ),
      );
    return rows;
  }

  private async issueSession(
    tx: Executor,
    params: {
      userId: string;
      email: string;
      companyId: string;
      role: Role;
      sessionNonce: string;
      familyId: string;
      meta: RequestMeta;
    },
  ): Promise<SessionTokens> {
    const accessToken = await signAccessToken(
      {
        sub: params.userId,
        companyId: params.companyId,
        role: params.role,
        snonce: params.sessionNonce,
      },
      this.keys.privateKey,
      this.env.ACCESS_TOKEN_TTL_SECONDS,
    );

    const refreshToken = generateRefreshToken();
    await tx.insert(refreshTokens).values({
      userId: params.userId,
      familyId: params.familyId,
      companyId: params.companyId,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
      createdIp: params.meta.ipAddress ?? null,
    });

    return { accessToken, refreshToken, expiresInSeconds: this.env.ACCESS_TOKEN_TTL_SECONDS };
  }

  /**
   * Remove os refresh tokens deste usuario que nao servem mais para nada.
   *
   * Um token consumido, revogado ou vencido nunca mais sera aceito - guardar
   * cada rotacao para sempre faria a tabela crescer com o USO, e nao com o
   * numero de sessoes. Feito no login, que ja e uma escrita, em vez de exigir
   * um agendador que o produto ainda nao tem.
   *
   * A janela de retencao existe para a deteccao de reuso: um token consumido
   * ha pouco precisa continuar no banco, senao reapresenta-lo pareceria apenas
   * "token desconhecido" e o alarme nao dispararia.
   */
  private async purgeDeadTokens(tx: Executor, userId: string): Promise<void> {
    const limite = new Date(Date.now() - REUSE_DETECTION_WINDOW_MS);
    await tx
      .delete(refreshTokens)
      .where(
        and(
          eq(refreshTokens.userId, userId),
          or(
            lt(refreshTokens.expiresAt, new Date()),
            and(isNotNull(refreshTokens.consumedAt), lt(refreshTokens.consumedAt, limite)),
            and(isNotNull(refreshTokens.revokedAt), lt(refreshTokens.revokedAt, limite)),
          ),
        ),
      );
  }

  private async rotateSessionNonce(tx: Executor, userId: string): Promise<void> {
    await tx.update(users).set({ sessionNonce: uuidv7() }).where(eq(users.id, userId));
    await tx
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
  }

  /**
   * Conta a tentativa errada e bloqueia ao passar do limite.
   *
   * O bloqueio e temporario, nunca permanente: bloqueio definitivo transforma
   * um ataque de forca bruta em negacao de servico contra o usuario legitimo,
   * que e justamente o que o atacante queria.
   */
  private async registerFailedAttempt(userId: string, resetCounter: boolean): Promise<void> {
    // Incremento no BANCO, e nao em memoria. Ler o contador no inicio do login
    // e escrever `lido + 1` faz N tentativas paralelas gravarem todas o mesmo
    // valor 1, e o bloqueio nunca dispara - que e justamente o cenario de um
    // ataque por forca bruta, o unico em que ele precisaria disparar.
    const max = this.env.LOGIN_MAX_ATTEMPTS;
    const lockMs = this.env.LOGIN_LOCK_MINUTES * 60_000;
    const base = resetCounter ? sql`0` : sql`${users.failedLoginAttempts}`;

    await this.db
      .update(users)
      .set({
        failedLoginAttempts: sql`${base} + 1`,
        lockedUntil: sql`CASE WHEN ${base} + 1 >= ${max}
                              THEN now() + (${lockMs} || ' milliseconds')::interval
                              ELSE NULL END`,
      })
      .where(eq(users.id, userId));
  }

  private async auditFailure(
    email: string,
    meta: RequestMeta,
    reason: string,
    userId?: string,
  ): Promise<void> {
    await this.db.transaction((tx) =>
      recordAudit(tx, {
        userId,
        action: "core.user.login",
        entityType: "user",
        // O e-mail tentado fica na trilha: e o que permite ver um ataque em
        // andamento. Nao ha senha nem token aqui.
        after: { email, reason },
        outcome: "failure",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      }),
    );
  }
}
