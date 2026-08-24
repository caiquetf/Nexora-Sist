import {
  REQUIRED_MODULE,
  REQUIRED_PERMISSION,
  type RequestWithContext,
  setRequestContext,
} from "@nexora/api-kit";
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
  companies,
  isRole,
  userCompanyAccess,
  users,
  verifyAccessToken,
  type Database,
  type Role,
} from "@nexora/core";
import { and, eq, isNull } from "drizzle-orm";
import { DATABASE } from "../persistence/database.module";
import { IS_PUBLIC } from "./public.decorator";
import { AuthService } from "./auth.service";
import { KeysService } from "./keys.service";
import { ModulesService } from "../modules/modules.service";
import { LicenseService } from "../licensing/license.service";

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
    private readonly auth: AuthService,
    private readonly license: LicenseService,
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
    if (!claims) throw new UnauthorizedException("Token inválido ou expirado.");

    // Uma leitura por requisicao resolve IDENTIDADE e AUTORIZACAO de uma vez.
    //
    // Identidade: o nonce faz logout, troca de senha e desativacao valerem na
    // hora, sem lista negra.
    //
    // Autorizacao: o vinculo com a empresa e o PAPEL vem do banco, nunca do
    // token. Confiar no papel do token deixaria um usuario rebaixado de admin
    // para viewer operando como admin ate o token expirar, e um usuario
    // removido da empresa continuaria dentro dela - por ate quinze minutos, sem
    // nada no sistema indicando isso. O token e afirmacao de IDENTIDADE; o que
    // essa identidade pode fazer se decide aqui, sempre fresco.
    const [session] = await this.db
      .select({
        nonce: users.sessionNonce,
        userActive: users.isActive,
        email: users.email,
        role: userCompanyAccess.role,
        linkActive: userCompanyAccess.isActive,
        companyActive: companies.isActive,
        companyDeletedAt: companies.deletedAt,
      })
      .from(users)
      .innerJoin(
        userCompanyAccess,
        and(
          eq(userCompanyAccess.userId, users.id),
          eq(userCompanyAccess.companyId, claims.companyId),
        ),
      )
      .innerJoin(companies, eq(companies.id, userCompanyAccess.companyId))
      .where(and(eq(users.id, claims.sub), isNull(users.deletedAt)))
      .limit(1);

    // Vinculo ausente cai aqui tambem: o innerJoin nao devolve linha.
    if (!session || !session.userActive) throw new UnauthorizedException("Sessao invalida.");
    if (session.nonce !== claims.snonce) throw new UnauthorizedException("Sessao encerrada.");
    if (!session.linkActive) throw new UnauthorizedException("Sem acesso a esta empresa.");
    if (!session.companyActive || session.companyDeletedAt !== null) {
      throw new UnauthorizedException("Empresa desativada.");
    }

    const role = session.role as Role;
    if (!isRole(role)) throw new UnauthorizedException("Sessao invalida.");

    // Filial escolhida: confere o acesso na mesma requisicao, pela mesma razao
    // que o papel vem do banco. Um vinculo retirado precisa valer agora.
    if (claims.branchId) {
      const alcancaveis = await this.auth.branchesFor(claims.sub, claims.companyId);
      if (!alcancaveis.some((b) => b.id === claims.branchId)) {
        throw new UnauthorizedException("Sem acesso a esta filial.");
      }
    }

    // A resolucao da matriz acontece so quando a rota exige modulo ou
    // permissao - que e o caso de toda rota de modulo de negocio. Ate la, `pode`
    // LANCA: uma rota que nao declarou nada e uma rota mal declarada, e negar em
    // silencio esconderia o defeito ate alguem reclamar de acesso negado.
    let responder: (permission: string) => boolean = () => {
      throw new Error(
        "ctx.pode() exige uma rota com @RequiresModule ou @RequiresPermission: sem eles a matriz de permissoes nao e resolvida.",
      );
    };

    setRequestContext(request, {
      userId: claims.sub,
      companyId: claims.companyId,
      ...(claims.branchId ? { branchId: claims.branchId } : {}),
      role,
      email: session.email,
      ...(request.ip ? { ipAddress: request.ip } : {}),
      ...(request.headers["user-agent"] ? { userAgent: request.headers["user-agent"] } : {}),
      pode: (permission: string) => responder(permission),
    });

    // Ordem do ARCHITECTURE.md 6.3: autenticado -> modulo -> permissao.
    // O modulo vem antes porque negar por modulo nao contratado e uma resposta
    // diferente de negar por falta de permissao - a primeira e conversa
    // comercial, a segunda e configuracao interna do cliente.
    const requiredModule = this.reflector.getAllAndOverride<string>(REQUIRED_MODULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    const required = this.reflector.getAllAndOverride<string>(REQUIRED_PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredModule && !required) return true;

    // Uma leitura com escopo cobre as duas decisoes - e a terceira, a do
    // `ctx.pode()` que o handler pode fazer sobre o corpo da requisicao.
    const gate = await this.modules.gateDataFor(claims.companyId);
    responder = (permission: string) => this.modules.permissions.can(role, permission, gate.grants);

    if (requiredModule) {
      // DUAS condicoes, com respostas DIFERENTES, porque sao conversas
      // diferentes (LICENSING.md 6.3): nao contratado e assunto comercial com o
      // fabricante; contratado e desligado e uma chave que o proprio
      // administrador do cliente liga. Dizer "nao licenciado" para o segundo
      // caso manda o cliente ligar para vendas por algo que ele resolve sozinho.
      //
      // A licenca vem primeiro: sem contrato, se a empresa ativou ou nao e
      // irrelevante.
      const { licensedModules } = this.license.capabilities();
      if (!licensedModules.has(requiredModule)) {
        throw new ForbiddenException({
          code: ApiErrorCode.MODULE_NOT_LICENSED,
          message: `O módulo "${requiredModule}" não está contratado nesta licença.`,
          details: [],
        });
      }
      if (!gate.activeModules.has(requiredModule)) {
        throw new ForbiddenException({
          code: ApiErrorCode.MODULE_NOT_ACTIVE,
          message: `O módulo "${requiredModule}" está contratado, mas não está ativo para esta empresa.`,
          details: [],
        });
      }
    }

    if (!required) return true;

    const grants = gate.grants;
    // Catalogo completo (kernel + modulos): uma permissao declarada por modulo
    // precisa existir para o registro, senao ele falha fechado e nega tudo.
    if (!this.modules.permissions.can(role, required, grants)) {
      throw new ForbiddenException({
        code: ApiErrorCode.PERMISSION_DENIED,
        message: `Requer a permissão ${required}.`,
        details: [],
      });
    }
    return true;
  }
}

function extractBearer(header: string | undefined): string | null {
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}
