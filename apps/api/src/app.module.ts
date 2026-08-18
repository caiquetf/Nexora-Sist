import { Module } from "@nestjs/common";
import { AuthModule } from "./auth/auth.module";
import { DatabaseModule } from "./persistence/database.module";
import { HealthModule } from "./health/health.module";

/**
 * Composicao da aplicacao.
 *
 * A partir da Fase 2 os modulos de negocio sao registrados dinamicamente a
 * partir do manifesto (MODULE_SYSTEM.md 5), e nao listados aqui a mao. O kernel
 * nunca importa um modulo de negocio diretamente.
 */
@Module({ imports: [DatabaseModule, AuthModule, HealthModule] })
export class AppModule {}
