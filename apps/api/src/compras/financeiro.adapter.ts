import { Global, Injectable, Logger, Module } from "@nestjs/common";
import {
  FinanceModule,
  PreferenciasService,
  TitulosService,
  type ContasPadrao,
} from "@nexora/module-finance";
import {
  FINANCEIRO_DA_COMPRA,
  gerarParcelas,
  type FinanceiroDaCompra,
} from "@nexora/module-purchases";
import { ModulesService } from "../modules/modules.service.js";

/**
 * A ponte entre Compras e Financeiro.
 *
 * Mora AQUI, e nao dentro de nenhum dos dois: um modulo nunca importa outro
 * (MODULE_SYSTEM.md 6). Compras declara `FinanceiroDaCompra` - "o que fazer com
 * o dinheiro quando a mercadoria entra" e regra DELE -, e o Financeiro so
 * implementa.
 *
 * O lancamento e o espelho do de Vendas: debita ESTOQUE - o que a empresa passa
 * a ter - e credita FORNECEDORES - o que ela passa a dever. Sem a conta de
 * estoque configurada nao ha lancamento possivel: uma perna so nao e partida
 * dobrada, e o banco recusa.
 *
 * Tres razoes para devolver lista vazia em vez de erro, e as tres importam:
 *
 *   1. **O modulo nao esta ativo.** Quem so quer controlar o que pediu e o que
 *      chegou continua comprando; a contabilidade e opcional.
 *   2. **Nao ha contas padrao configuradas.** Uma instalacao recem-feita nao
 *      tem plano de contas, e o primeiro recebimento dela nao pode falhar.
 *   3. **O recebimento ja tem titulo.** A retomada da entrada passa por aqui de
 *      novo, e um segundo titulo pagaria o fornecedor duas vezes.
 *
 * Em nenhum dos tres a mercadoria volta para o caminhao: ela ja esta no galpao.
 * O `doctor` financeiro acha o recebimento sem titulo - que e o modo de falha
 * VISIVEL, e o unico aceitavel.
 */
@Injectable()
export class FinanceiroDoModuloFinanceParaCompra implements FinanceiroDaCompra {
  private readonly log = new Logger("FinanceiroDaCompra");

  constructor(
    private readonly modulos: ModulesService,
    private readonly titulos: TitulosService,
    private readonly preferencias: PreferenciasService,
  ) {}

  async emitirTitulosDaCompra(
    ator: { companyId: string; userId: string },
    recebimento: {
      receiptId: string;
      orderId: string;
      branchId: string;
      supplierId: string;
      numero: string;
      total: string;
      recebidoEm: string;
      paymentTerms: string | null;
    },
  ): Promise<readonly string[]> {
    const ativos = await this.modulos.activeFor(ator.companyId);
    if (!ativos.has("finance")) return [];

    const contas: ContasPadrao = await this.preferencias.contasPadrao(ator);
    if (!contas.fornecedores || !contas.estoque) {
      this.log.warn(
        `Recebimento ${recebimento.numero} sem título: a empresa não configurou as contas padrão de fornecedores e de estoque.`,
      );
      return [];
    }

    // Idempotencia por (origem, RECEBIMENTO) - e nao por pedido: um pedido tem
    // varias remessas, e cada uma e uma divida propria. Amarrar ao pedido faria
    // a segunda remessa nao gerar titulo nenhum, e a empresa deixaria de pagar
    // o que recebeu.
    const jaEmitido = await this.titulos.daOrigem(ator, "purchase", recebimento.receiptId);
    if (jaEmitido) return [jaEmitido];

    // As parcelas da condicao do pedido. Sem condicao, `gerarParcelas` devolve
    // uma unica parcela vencendo na data do recebimento - o obvio, e nao trinta
    // dias inventados aqui.
    const parcelas = gerarParcelas(
      recebimento.total,
      recebimento.paymentTerms,
      recebimento.recebidoEm,
    );

    // Numa transacao SO: o plano de parcelas e tudo ou nada.
    //
    // Emitindo uma por vez, cada uma com a propria transacao, uma falha no meio
    // deixaria um plano PARCIAL - a primeira parcela existe, a terceira nao, e
    // nada saberia que faltam duas: a conferencia por documento de origem acha
    // a primeira e conclui que o recebimento ja tem titulo. A divida sumiria
    // pela metade, sem erro nenhum.
    return this.titulos.emitirLote(
      ator,
      parcelas.map((parcela) => ({
        branchId: recebimento.branchId,
        kind: "payable" as const,
        partnerId: recebimento.supplierId,
        description:
          parcelas.length === 1
            ? `Compra ${recebimento.numero}`
            : `Compra ${recebimento.numero} — parcela ${parcela.numero}/${parcelas.length}`,
        issueDate: recebimento.recebidoEm,
        dueDate: parcela.vencimento,
        amount: parcela.valor,
        // Debito no que a empresa passa a TER; credito no que ela passa a DEVER.
        accountId: contas.estoque!,
        counterAccountId: contas.fornecedores!,
        origin: "purchase",
        // Todas as parcelas apontam para o MESMO recebimento: e ele o fato que
        // gerou a divida, e e por ele que a idempotencia acima pergunta.
        referenceId: recebimento.receiptId,
      })),
    );
  }
}

/** Global porque Compras injeta o token sem importar isto. */
@Global()
@Module({
  imports: [FinanceModule],
  providers: [{ provide: FINANCEIRO_DA_COMPRA, useClass: FinanceiroDoModuloFinanceParaCompra }],
  exports: [FINANCEIRO_DA_COMPRA],
})
export class FinanceiroDeCompraModule {}
