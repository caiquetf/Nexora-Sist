import { Global, Injectable, Logger, Module } from "@nestjs/common";
import { paraInteiro, paraTexto } from "@nexora/core";
import {
  FinanceModule,
  PreferenciasService,
  TitulosService,
  type ContasPadrao,
} from "@nexora/module-finance";
import { FINANCEIRO_DO_BALCAO, type FinanceiroDoBalcao } from "@nexora/module-pos";
import { ModulesService } from "../modules/modules.service.js";

/**
 * A ponte entre o PDV e o Financeiro.
 *
 * Mora AQUI, e nao dentro de nenhum dos dois: um modulo nunca importa outro
 * (MODULE_SYSTEM.md 6).
 *
 * O que ela faz e uma coisa so, e o motivo e comercial antes de ser tecnico: a
 * venda de balcao ja gera titulo a receber - isso e regra de Vendas -, e um
 * titulo em ABERTO para uma venda paga no ato encheria o contas a receber de
 * lixo que ninguem consegue conciliar. Quem paga no ato nao deve nada.
 *
 * Quatro razoes para devolver `false` em vez de erro, e as quatro importam:
 *
 *   1. **O Financeiro nao esta ativo.** Uma loja que so quer vender no balcao
 *      nao ativa a contabilidade, e continua vendendo.
 *   2. **Nao ha conta de caixa configurada.** Instalacao recem-feita nao tem
 *      plano de contas, e o primeiro cupom dela nao pode falhar.
 *   3. **A venda nao gerou titulo.** A emissao tambem falha fechada por
 *      configuracao, e nao ha o que baixar.
 *   4. **O titulo ja esta quitado.** A retomada passaria por aqui de novo, e
 *      uma segunda baixa lancaria a mesma entrada de caixa duas vezes.
 *
 * Em nenhuma delas a mercadoria volta para a prateleira: ela ja saiu com o
 * cliente e o dinheiro ja esta na gaveta. O `doctor` financeiro acha o titulo
 * em aberto de uma venda paga - que e o modo de falha VISIVEL, e o unico
 * aceitavel.
 */
@Injectable()
export class FinanceiroDoModuloFinanceParaBalcao implements FinanceiroDoBalcao {
  private readonly log = new Logger("FinanceiroDoBalcao");

  constructor(
    private readonly modulos: ModulesService,
    private readonly titulos: TitulosService,
    private readonly preferencias: PreferenciasService,
  ) {}

  async baixarVendaDoBalcao(
    ator: { companyId: string; userId: string },
    venda: { saleId: string; valorPago: string; pagoEm: string },
  ): Promise<boolean> {
    const ativos = await this.modulos.activeFor(ator.companyId);
    if (!ativos.has("finance")) return false;

    const tituloId = await this.titulos.daOrigem(ator, "sale", venda.saleId);
    if (!tituloId) return false;

    const contas: ContasPadrao = await this.preferencias.contasPadrao(ator);
    if (!contas.caixa) {
      this.log.warn(
        `Venda ${venda.saleId} paga no balcão sem baixa: a empresa não configurou a conta padrão de caixa.`,
      );
      return false;
    }

    const titulo = await this.titulos.detalhe(ator, tituloId);
    if (titulo.status === "cancelled") return false;

    // O que BAIXAR e o menor entre o pago e o que resta em aberto - e nao o
    // valor pago cru. O titulo ja quitado devolve zero e nao vira baixa
    // nenhuma; a diferenca de centavo entre o cupom e o titulo, se houver, nao
    // derruba a venda com "a baixa passa do titulo".
    const emAberto = paraInteiro(titulo.openAmount);
    if (emAberto <= 0n) return false;
    const pago = paraInteiro(venda.valorPago);
    const baixar = paraTexto(pago < emAberto ? pago : emAberto);

    await this.titulos.baixar(ator, tituloId, {
      settlementDate: venda.pagoEm,
      amount: baixar,
      // A contrapartida e o CAIXA: o dinheiro entrou na gaveta. Amarrar isso a
      // uma conta bancaria faria o balcao depender de um cadastro que a loja
      // pequena nao tem, e o dinheiro do dia so aparece no banco no deposito.
      financialAccountId: contas.caixa,
      notes: "Recebido no balcão (PDV)",
    });
    return true;
  }
}

/** Global porque o PDV injeta o token sem importar isto. */
@Global()
@Module({
  imports: [FinanceModule],
  providers: [{ provide: FINANCEIRO_DO_BALCAO, useClass: FinanceiroDoModuloFinanceParaBalcao }],
  exports: [FINANCEIRO_DO_BALCAO],
})
export class FinanceiroDoBalcaoModule {}
