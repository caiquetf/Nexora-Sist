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
import { RegistryModule } from "@nexora/module-registry";
import { FinanceModule } from "@nexora/module-finance";
import { FinanceiroDeVendaModule } from "./vendas/financeiro.adapter";
import { InventoryModule } from "@nexora/module-inventory";
import { CatalogoModule } from "./estoque/catalogo.adapter";
import { SalesModule } from "@nexora/module-sales";
import { PontesDeVendaModule } from "./vendas/pontes.adapter";
import { PurchasesModule } from "@nexora/module-purchases";
import { PontesDeCompraModule } from "./compras/pontes.adapter";
import { FinanceiroDeCompraModule } from "./compras/financeiro.adapter";
import { PosModule } from "@nexora/module-pos";
import { PontesDoBalcaoModule } from "./pdv/pontes.adapter";
import { FiscalModule } from "@nexora/module-fiscal";
import { PontesDoFiscalModule } from "./fiscal/pontes.adapter";
import { EcommerceModule } from "@nexora/module-ecommerce";
import { PontesDaLojaModule } from "./loja/pontes.adapter";
import { FinanceiroDoBalcaoModule } from "./pdv/financeiro.adapter";
import { CentralModule } from "@nexora/module-central";
import { PontesDaCentralModule } from "./central/pontes.adapter";

/**
 * Composicao da aplicacao.
 *
 * Os modulos de negocio sao listados AQUI, a mao, e isso e a decisao - nao uma
 * pendencia. O comentario anterior prometia registro dinamico a partir do
 * manifesto; `MODULE_SYSTEM.md` 5 conta por que essa promessa caiu: com
 * multiempresa na frente, o modulo pode estar ativo para a empresa A e inativo
 * para a B ao mesmo tempo, entao as ROTAS precisam existir de qualquer forma.
 * Registro dinamico nao resolveria o problema real e ainda traria um grafo de
 * injecao mutavel em tempo de execucao.
 *
 * O que muda sem restart e a ATIVACAO por empresa - uma linha em
 * `company_modules` que o `@RequiresModule` consulta a cada requisicao.
 *
 * "O kernel nunca importa um modulo de negocio" continua valendo, e e sobre
 * `packages/core`: e la que a regra e testada. Este arquivo e a raiz de
 * COMPOSICAO da aplicacao - o unico lugar cujo trabalho e justamente saber
 * quais pecas existem nesta instalacao.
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

    // Modulos de negocio. Cada um traz os proprios controllers; as rotas sao
    // registradas na PARTIDA, e a ativacao por empresa muda a resposta do
    // guard, nao a existencia da rota (MODULE_SYSTEM.md 5).
    RegistryModule,
    InventoryModule,
    SalesModule,
    PurchasesModule,
    PosModule,
    FiscalModule,
    EcommerceModule,
    FinanceModule,
    CentralModule,
    PontesDaCentralModule,
    FinanceiroDeVendaModule,
    FinanceiroDeCompraModule,
    FinanceiroDoBalcaoModule,

    // A ponte entre Estoque e Cadastros. Um modulo nunca importa outro: o
    // Estoque declara a porta, e esta aplicacao - que conhece as duas pecas -
    // a implementa. Ver `estoque/catalogo.adapter.ts`.
    CatalogoModule,

    // As pontes de Vendas com Cadastros e Estoque. Mesma regra: o modulo
    // declara a porta, e esta aplicacao - que conhece as tres pecas - a
    // implementa. Ver `vendas/pontes.adapter.ts`.
    PontesDeVendaModule,
    PontesDeCompraModule,
    PontesDoBalcaoModule,
    PontesDoFiscalModule,
    PontesDaLojaModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*path");
  }
}
