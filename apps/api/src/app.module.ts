import { MiddlewareConsumer, Module, type NestModule } from "@nestjs/common";
import { RequestLoggerMiddleware } from "./common/request-logger.middleware";
import { AuthModule } from "./auth/auth.module";
import { BootstrapModule } from "./bootstrap/bootstrap.module";
import { ModulesModule } from "./modules/modules.module";
import { DatabaseModule } from "./persistence/database.module";
import { HealthModule } from "./health/health.module";
import { LicensingModule } from "./licensing/licensing.module";
import { UsersModule } from "./users/users.module";
import { CompaniesModule } from "./companies/companies.module";
import { PermissionsModule } from "./permissions/permissions.module";
import { AuditModule } from "./audit/audit.module";
import { ExportModule } from "./export/export.module";

/**
 * Composicao da aplicacao.
 *
 * A partir da Fase 2 os modulos de negocio sao registrados dinamicamente a
 * partir do manifesto (MODULE_SYSTEM.md 5), e nao listados aqui a mao. O kernel
 * nunca importa um modulo de negocio diretamente.
 */
@Module({
  imports: [
    DatabaseModule,
    LicensingModule,
    ModulesModule,
    AuthModule,
    BootstrapModule,
    UsersModule,
    CompaniesModule,
    PermissionsModule,
    AuditModule,
    ExportModule,
    HealthModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*path");
  }
}
