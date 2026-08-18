import { Module } from "@nestjs/common";
import { HealthModule } from "./health/health.module";

/**
 * Composicao da aplicacao.
 *
 * A partir da Fase 2 os modulos de negocio sao registrados dinamicamente a
 * partir do manifesto (MODULE_SYSTEM.md 5), e nao listados aqui a mao. O kernel
 * nunca importa um modulo de negocio diretamente.
 */
@Module({ imports: [HealthModule] })
export class AppModule {}
