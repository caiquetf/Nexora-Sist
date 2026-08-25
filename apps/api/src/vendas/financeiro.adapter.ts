import { Global, Injectable, Logger, Module } from "@nestjs/common";
import {
  FinanceModule,
  PreferenciasService,
  TitulosService,
  type ContasPadrao,
} from "@nexora/module-finance";
import { FINANCEIRO_DA_VENDA, type FinanceiroDaVenda } from "@nexora/module-sales";
import { ModulesService } from "../modules/modules.service.js";

/**
 * A ponte entre Vendas e Financeiro.
 *
 * Mora AQUI, e nao dentro de nenhum dos dois: um modulo nunca importa outro
 * (MODULE_SYSTEM.md 6). Vendas declara `FinanceiroDaVenda` - "o que fazer com o
 * dinheiro quando a venda fecha" e regra DELE -, e o Financeiro so implementa.
 *
 * Tres razoes para devolver `null` em vez de erro, e as tres importam:
 *
 *   1. **O modulo nao esta ativo.** A instalacao que so quer balcao continua
 *      vendendo; a contabilidade e opcional.
 *   2. **Nao ha contas padrao configuradas.** Uma instalacao recem-feita nao
 *      tem plano de contas, e a primeira venda dela nao pode falhar por isso.
 *   3. **A venda ja tem titulo.** A retomada da baixa passa por aqui de novo, e
 *      um segundo titulo cobraria o cliente duas vezes.
 *
 * Em nenhum dos tres a venda e desfeita: a mercadoria ja saiu. O `doctor`
 * financeiro acha a venda concluida sem titulo - que e o modo de falha VISIVEL,
 * e o unico aceitavel.
 */
@Injectable()
export class FinanceiroDoModuloFinance implements FinanceiroDaVenda {
  private readonly log = new Logger("FinanceiroDaVenda");

  constructor(
    private readonly modulos: ModulesService,
    private readonly titulos: TitulosService,
    private readonly preferencias: PreferenciasService,
  ) {}

  async emitirTituloDaVenda(
    ator: { companyId: string; userId: string },
    venda: {
      orderId: string;
      branchId: string;
      customerId: string;
      numero: string;
      total: string;
      emitidaEm: string;
    },
  ): Promise<string | null> {
    const ativos = await this.modulos.activeFor(ator.companyId);
    if (!ativos.has("finance")) return null;

    const contas: ContasPadrao = await this.preferencias.contasPadrao(ator);
    if (!contas.clientes || !contas.receitaDeVendas) {
      this.log.warn(
        `Venda ${venda.numero} concluída sem título: a empresa não configurou as contas padrão de clientes e de receita de vendas.`,
      );
      return null;
    }

    // Idempotencia por (origem, documento): a retomada da baixa chama isto de
    // novo, e um segundo titulo cobraria o cliente duas vezes.
    const jaEmitido = await this.titulos.daOrigem(ator, "sale", venda.orderId);
    if (jaEmitido) return jaEmitido;

    const titulo = await this.titulos.emitir(ator, {
      branchId: venda.branchId,
      kind: "receivable",
      partnerId: venda.customerId,
      description: `Venda ${venda.numero}`,
      issueDate: venda.emitidaEm,
      // Sem prazo cadastrado ainda: vence na emissao. A condicao de pagamento
      // e da Fase 9, e inventar trinta dias aqui seria pior do que o obvio.
      dueDate: venda.emitidaEm,
      amount: venda.total,
      accountId: contas.clientes,
      counterAccountId: contas.receitaDeVendas,
      origin: "sale",
      referenceId: venda.orderId,
    });
    return titulo.id;
  }
}

/** Global porque Vendas injeta o token sem importar este modulo. */
@Global()
@Module({
  imports: [FinanceModule],
  providers: [{ provide: FINANCEIRO_DA_VENDA, useClass: FinanceiroDoModuloFinance }],
  exports: [FINANCEIRO_DA_VENDA],
})
export class FinanceiroDeVendaModule {}
