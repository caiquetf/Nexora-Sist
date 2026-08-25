import { Module } from "@nestjs/common";
import { FinanceiroController } from "./api/financeiro.controller.js";
import { ContasService } from "./application/contas.service.js";
import { LancamentosService } from "./application/lancamentos.service.js";
import { PreferenciasService } from "./application/preferencias.service.js";
import { ConciliacaoService } from "./application/conciliacao.service.js";
import { RelatoriosService } from "./application/relatorios.service.js";
import { TitulosService } from "./application/titulos.service.js";

/**
 * A composicao do modulo Financeiro.
 *
 * Nao importa modulo nenhum: o que ele precisa de fora - o parceiro de uma
 * linha - chega por porta, e quem liga e a aplicacao (MODULE_SYSTEM.md 6).
 */
@Module({
  controllers: [FinanceiroController],
  providers: [
    ContasService,
    LancamentosService,
    TitulosService,
    PreferenciasService,
    RelatoriosService,
    ConciliacaoService,
  ],
  exports: [
    ContasService,
    LancamentosService,
    TitulosService,
    PreferenciasService,
    RelatoriosService,
  ],
})
export class FinanceModule {}
