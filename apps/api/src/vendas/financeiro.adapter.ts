import { Global, Injectable, Logger, Module } from "@nestjs/common";
import {
  FinanceModule,
  PreferenciasService,
  TitulosService,
  type ContasPadrao,
} from "@nexora/module-finance";
import {
  ORIGENS_DE_TITULO,
  type DocumentoDeOrigem,
  type OrigemDeDocumento,
  type OrigensDeTitulo,
} from "@nexora/module-finance";
import { FINANCEIRO_DA_VENDA, VendasService, type FinanceiroDaVenda } from "@nexora/module-sales";
import { SalesModule } from "@nexora/module-sales";
import { ComprasService, PurchasesModule } from "@nexora/module-purchases";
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
    //
    // A leitura abaixo e o caminho COMUM, e nao a garantia. Ela e seguida de
    // uma escrita em outra transacao, e duas requisicoes simultaneas passavam
    // pelas duas - era isso que o comentario acima prometia e nao cumpria.
    // A garantia e `uq_finance_document_por_venda` (migration 0005 do
    // Financeiro), e o `catch` mais abaixo e o que transforma o conflito dela
    // em "ja existe" em vez de 500.
    const jaEmitido = await this.titulos.daOrigem(ator, "sale", venda.orderId);
    if (jaEmitido) return jaEmitido;

    try {
      // As contas ja foram conferidas acima; passam como texto para o tipo
      // carregar essa conferencia, em vez de o metodo abaixo reconferir.
      return await this.emitirNovo(ator, venda, contas.clientes, contas.receitaDeVendas);
    } catch (erro) {
      if (codigoDoPostgres(erro) !== "23505") throw erro;
      // Outra requisicao emitiu entre a leitura e a escrita. O titulo existe -
      // e o dela, e e o unico.
      return this.titulos.daOrigem(ator, "sale", venda.orderId);
    }
  }

  private async emitirNovo(
    ator: Parameters<FinanceiroDoModuloFinance["emitirTituloDaVenda"]>[0],
    venda: Parameters<FinanceiroDoModuloFinance["emitirTituloDaVenda"]>[1],
    contaDeClientes: string,
    contaDeReceita: string,
  ): Promise<string> {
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
      accountId: contaDeClientes,
      counterAccountId: contaDeReceita,
      origin: "sale",
      referenceId: venda.orderId,
    });
    return titulo.id;
  }
}

/**
 * A ponte no sentido contrario: o `doctor` do Financeiro perguntando a Vendas.
 *
 * O `doctor` precisa saber quais vendas foram concluidas para apontar as que
 * ficaram sem titulo. A primeira versao consultava `sales_orders` por SQL - o
 * que nao importa o codigo do outro modulo, mas acopla ao SCHEMA dele, que e
 * pior: nada acusa quando aquele schema mudar.
 *
 * Aqui o Financeiro pergunta pela porta, e quem responde e o dono do dado.
 */
@Injectable()
export class OrigensDeVenda implements OrigensDeTitulo {
  constructor(
    private readonly modulos: ModulesService,
    private readonly vendas: VendasService,
    private readonly compras: ComprasService,
  ) {}

  /**
   * As origens que ESTA instalacao sabe conferir.
   *
   * Declaradas aqui, e nao dentro do Financeiro: a aplicacao e o unico lugar
   * cujo trabalho e saber quais modulos existem. Enquanto o `doctor` filtrava
   * `origin = 'sale'` no proprio SQL, um recebimento de compra sem titulo a
   * pagar era invisivel - e tres comentarios no modulo de Compras prometiam o
   * contrario.
   */
  origens(): readonly OrigemDeDocumento[] {
    return [
      {
        origem: "sale",
        tipo: "venda_sem_titulo",
        entidade: "sales_order",
        rotulo: "A venda",
        conserto:
          "Configure as contas padrão em Financeiro e emita o título manualmente, apontando esta venda.",
      },
      {
        origem: "purchase",
        tipo: "recebimento_sem_titulo",
        entidade: "purchase_receipt",
        rotulo: "O recebimento",
        conserto:
          "Configure as contas padrão de fornecedores e de estoque em Financeiro e emita o título manualmente, apontando este recebimento.",
      },
    ];
  }

  async concluidosSemTitulo(
    companyId: string,
    origem: string,
    idsComTitulo: readonly string[],
  ): Promise<readonly DocumentoDeOrigem[]> {
    const ativos = await this.modulos.activeFor(companyId);
    const jaTem = new Set(idsComTitulo);
    const ator = { companyId, userId: SISTEMA };

    if (origem === "sale") {
      // Sem Vendas ativo nao ha venda sem titulo. Lista vazia e a resposta
      // certa, e nao um erro.
      if (!ativos.has("sales")) return [];
      const concluidas = await this.vendas.concluidas(ator);
      return concluidas
        .filter((v) => !jaTem.has(v.id))
        .map((v) => ({ id: v.id, numero: v.numero, total: v.total }));
    }

    if (origem === "purchase") {
      if (!ativos.has("purchases")) return [];
      // O que gera o passivo e o RECEBIMENTO, e nao o pedido: e por recebimento
      // que a idempotencia pergunta, e e ele que precisa aparecer aqui.
      const recebidos = await this.compras.recebimentosParaConferencia(ator);
      return recebidos
        .filter((r) => !jaTem.has(r.id))
        .map((r) => ({ id: r.id, numero: r.numero, total: r.total }));
    }

    return [];
  }
}

/**
 * O ator do `doctor` e o SISTEMA, e nao a pessoa que abriu o relatorio.
 *
 * A consulta nao escreve nada, e usar o id de quem consultou faria a trilha de
 * auditoria registrar leituras como se fossem acoes dela.
 */
const SISTEMA = "00000000-0000-0000-0000-000000000000";

/** Global porque Vendas e Financeiro injetam os tokens sem importar isto. */
@Global()
@Module({
  imports: [FinanceModule, SalesModule, PurchasesModule],
  providers: [
    { provide: FINANCEIRO_DA_VENDA, useClass: FinanceiroDoModuloFinance },
    { provide: ORIGENS_DE_TITULO, useClass: OrigensDeVenda },
  ],
  exports: [FINANCEIRO_DA_VENDA, ORIGENS_DE_TITULO],
})
export class FinanceiroDeVendaModule {}

/**
 * O codigo do PostgreSQL, andando pela cadeia de `cause`.
 *
 * O drizzle embrulha o erro do driver: o `code` de verdade mora em `cause`, e
 * ler so o topo faz todo conflito de unicidade parecer erro generico.
 */
function codigoDoPostgres(erro: unknown): string | undefined {
  let atual: unknown = erro;
  for (let salto = 0; salto < 5 && atual; salto += 1) {
    const codigo = (atual as { code?: unknown }).code;
    if (typeof codigo === "string") return codigo;
    atual = (atual as { cause?: unknown }).cause;
  }
  return undefined;
}
