import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ApiErrorCode } from "@nexora/contracts";
import {
  isRole,
  settings,
  users,
  verifyAccessToken,
  withTenantTransaction,
  type Database,
  type PermissionGrants,
} from "@nexora/core";
import { and, eq, isNull } from "drizzle-orm";
import { DATABASE } from "../persistence/database.module";
import { setRequestContext, type RequestWithContext } from "../context/request-context";
import { IS_PUBLIC } from "./public.decorator";
import { REQUIRED_PERMISSION } from "./permissions.decorator";
import { KeysService } from "./keys.service";
import { ModulesService } from "../modules/modules.service";
import { REQUIRED_MODULE } from "../modules/module.decorator";

/** Chave sob a qual as concessoes por empresa sao guardadas em `settings`. */
export const ROLE_GRANTS_KEY = "core.role_grants";

/**
 * Autenticacao e autorizacao, na ordem do ARCHITECTURE.md 6.3.
 *
 * Registrado globalmente e NEGANDO por padrao: rota sem `@Public()` exige
 * token. A licenca entra aqui na Fase 3, entre a autenticacao e a permissao.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly keys: KeysService,
    private readonly modules: ModulesService,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const token = extractBearer(request.headers.authorization);
    if (!token) throw new UnauthorizedException("Autenticacao necessaria.");

    const claims = await verifyAccessToken(token, this.keys.publicKey);
    if (!claims) throw new UnauthorizedException("Token invalido ou expirado.");
    if (!isRole(claims.role)) throw new UnauthorizedException("Token invalido.");

    // O nonce e conferido a cada requisicao, contra o banco. E o que faz logout,
    // troca de senha e desativacao valerem NA HORA, e nao quando o token
    // expirar. Custa uma leitura por requisicao, e e o preco de revogacao real.
    const [user] = await this.db
      .select({ nonce: users.sessionNonce, active: users.isActive, email: users.email })
      .from(users)
      .where(and(eq(users.id, claims.sub), isNull(users.deletedAt)))
      .limit(1);

    if (!user || !user.active) throw new UnauthorizedException("Sessao invalida.");
    if (user.nonce !== claims.snonce) throw new UnauthorizedException("Sessao encerrada.");

    setRequestContext(request, {
      userId: claims.sub,
      companyId: claims.companyId,
      ...(claims.branchId ? { branchId: claims.branchId } : {}),
      role: claims.role,
      email: user.email,
      ...(request.ip ? { ipAddress: request.ip } : {}),
      ...(request.headers["user-agent"] ? { userAgent: request.headers["user-agent"] } : {}),
    });

    // Ordem do ARCHITECTURE.md 6.3: autenticado -> modulo -> permissao.
    // O modulo vem antes porque negar por modulo nao contratado e uma resposta
    // diferente de negar por falta de permissao - a primeira e conversa
    // comercial, a segunda e configuracao interna do cliente.
    const requiredModule = this.reflector.getAllAndOverride<string>(REQUIRED_MODULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredModule) {
      const active = await this.modules.activeFor(claims.companyId);
      if (!active.has(requiredModule)) {
        throw new ForbiddenException({
          code: ApiErrorCode.MODULE_NOT_LICENSED,
          message: `O modulo "${requiredModule}" nao esta ativo para esta empresa.`,
          details: [],
        });
      }
    }

    const required = this.reflector.getAllAndOverride<string>(REQUIRED_PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) return true;

    const grants = await this.grantsFor(claims.companyId);
    // Catalogo completo (kernel + modulos): uma permissao declarada por modulo
    // precisa existir para o registro, senao ele falha fechado e nega tudo.
    if (!this.modules.permissions.can(claims.role, required, grants)) {
      throw new ForbiddenException({
        code: ApiErrorCode.PERMISSION_DENIED,
        message: `Requer a permissao ${required}.`,
        details: [],
      });
    }
    return true;
  }

  /**
   * Concessoes desta empresa, guardadas como uma linha de `settings`.
   *
   * Resolvidas por requisicao, e nao embutidas no token: uma permissao revogada
   * agora vale agora, e nao daqui a quinze minutos (ARCHITECTURE.md 6.2).
   *
   * A leitura acontece DENTRO de uma transacao com escopo. `settings` tem Row
   * Level Security, e sem o escopo publicado a policy so libera as linhas de
   * nivel sistema - a linha da empresa ficaria invisivel e toda empresa cairia
   * calada no padrao do registro, ignorando a configuracao do cliente. Isso
   * acontecia apenas em producao: os testes rodavam como superusuario, que
   * ignora RLS, e passavam sem exercitar a policy.
   */
  private async grantsFor(companyId: string): Promise<PermissionGrants> {
    const [row] = await withTenantTransaction(this.db, companyId, (tx) =>
      tx
        .select({ value: settings.value })
        .from(settings)
        .where(and(eq(settings.companyId, companyId), eq(settings.key, ROLE_GRANTS_KEY)))
        .limit(1),
    );
    if (!row) return {};
    try {
      const parsed: unknown = JSON.parse(row.value);
      return typeof parsed === "object" && parsed !== null ? (parsed as PermissionGrants) : {};
    } catch {
      // Concessao ilegivel cai no padrao do registro, que e o comportamento
      // seguro: o padrao nunca concede mais do que o catalogo previu.
      return {};
    }
  }
}

function extractBearer(header: string | undefined): string | null {
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}
