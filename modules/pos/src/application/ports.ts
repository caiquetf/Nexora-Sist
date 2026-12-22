/**
 * O que o PDV precisa de OUTROS modulos - e nao vai buscar.
 *
 * Um modulo nunca importa outro (MODULE_SYSTEM.md 6, regra 1). Quem consome
 * declara a interface no proprio pacote; quem fornece a implementa; a aplicacao
 * liga as pontas.
 *
 * A porta mais importante daqui e a de VENDAS, e o motivo e estrutural: o PDV
 * nao guarda venda propria. Uma venda de balcao e uma venda, e ter documento
 * proprio criaria dois lugares para responder "quanto vendi hoje".
 */

export interface ProdutoNoBalcao {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unitCode: string;
  readonly casasDaUnidade: number;
  readonly salePrice: string | null;
  /**
   * O teto de desconto do produto, para a PREVIA do desconto de pagamento na
   * tela. Quem decide e Vendas; sem isto, a tela mostraria 10% numa peca com
   * teto de 5%, e o Pix pago pela tela nao cobriria a venda.
   */
  readonly teto?: { readonly tipo: "percent" | "amount"; readonly valor: string } | null;
}

export interface CatalogoDoBalcao {
  /**
   * O produto pelo codigo BIPADO - codigo de barras ou SKU, correspondencia
   * exata.
   *
   * Exata, e nao aproximada: no balcao ninguem confere a tela antes de somar ao
   * cupom, e vender o produto errado com o cliente na frente e o pior desfecho
   * que este modulo tem. E consulta ao banco, e nao uma janela de resultados
   * comparada aqui - o item que ficasse fora da janela apareceria como
   * "produto nao cadastrado" para um produto que existe (CLAUDE.md, defeito 3).
   */
  porCodigo(companyId: string, codigo: string): Promise<ProdutoNoBalcao | null>;

  /**
   * O parceiro, se ele for CLIENTE desta empresa.
   *
   * `null` para quem nao existe, foi removido, ou e apenas fornecedor. Serve a
   * dois usos, e os dois precisam da mesma resposta: conferir o consumidor
   * padrao configurado nas preferencias antes de vender em nome dele, e recusar
   * na configuracao um parceiro que nao pode receber venda.
   */
  cliente(companyId: string, partnerId: string): Promise<{ id: string; name: string } | null>;
}

export interface ItemDoCupom {
  readonly productId: string;
  readonly quantity: string;
  readonly unitPrice?: string | null;
  readonly discount?: string | null;
}

export interface VendaDoBalcao {
  readonly id: string;
  readonly numero: string;
  readonly total: string;
  /** Quanto do desconto veio da regra "no Pix ou no dinheiro". */
  readonly descontoDePagamento: string;
  /** O premio do cartao fidelidade usado nesta venda. */
  readonly premio: string;
}

export interface PedidoDoBalcao {
  readonly branchId: string;
  readonly customerId: string;
  readonly warehouseId: string;
  readonly discount?: string | null;
  readonly items: readonly ItemDoCupom[];
}

/**
 * Cartao fidelidade no balcao. `ganhar`: o cliente foi identificado (o
 * consumidor padrao nao junta selo). `resgatar`: usa o premio nesta compra.
 */
export interface FidelidadeNoBalcao {
  readonly ganhar: boolean;
  readonly resgatar: boolean;
}

/** O cliente quis o desconto de pagamento da loja, e paga nestas formas. */
export interface PagamentoComDesconto {
  readonly comDesconto: boolean;
  readonly formas: readonly string[];
}

export interface VendasDoBalcao {
  /**
   * Registra a venda de balcao: nasce concluida, baixa estoque, gera titulo.
   *
   * Num passo so. Criar orcamento e depois confirmar e concluir seriam tres
   * transacoes, e uma queda de rede entre elas deixaria um documento pendurado
   * no meio do movimento - com a fila esperando e o operador sem saber.
   */
  venderNoBalcao(
    ator: { companyId: string; userId: string },
    venda: PedidoDoBalcao,
    pagamento?: PagamentoComDesconto,
    fidelidade?: FidelidadeNoBalcao,
  ): Promise<VendaDoBalcao>;

  /**
   * O total que `venderNoBalcao` daria, sem gravar nada.
   *
   * Para conferir o pagamento ANTES de a venda existir: o desconto de
   * pagamento e o teto de cada produto sao calculados em Vendas, e um total
   * calculado aqui (ou na tela) que divergisse deixaria a venda registrada e
   * sem pagamento.
   */
  simularBalcao(
    ator: { companyId: string; userId: string },
    venda: PedidoDoBalcao,
    pagamento?: PagamentoComDesconto,
    fidelidade?: FidelidadeNoBalcao,
  ): Promise<{
    readonly total: string;
    readonly descontoDePagamento: string;
    readonly premio: string;
  }>;

  /** A venda, para o cupom e para a ficha do caixa. */
  detalhe(
    ator: { companyId: string; userId: string },
    saleId: string,
  ): Promise<{
    readonly numero: string;
    readonly total: string;
    readonly items: readonly {
      readonly description: string;
      readonly unitCode: string;
      readonly quantity: string;
      readonly unitPrice: string;
      readonly total: string;
    }[];
  } | null>;

  /**
   * Numero, total, cliente e situacao de varias vendas, numa ida so.
   *
   * Para o monitor do caixa, que lista o turno inteiro: `detalhe` venda a
   * venda seriam cem idas ao banco num sabado movimentado. A venda que nao
   * voltar (removida, de outra empresa) simplesmente nao aparece no mapa - e a
   * tela diz isso, em vez de inventar um numero.
   */
  resumos(
    ator: { companyId: string; userId: string },
    saleIds: readonly string[],
  ): Promise<ReadonlyMap<string, ResumoDaVendaDoBalcao>>;

  /**
   * Os orcamentos em aberto, os mais recentes primeiro, para o caixa puxar.
   * `total` e quantos existem: a tela diz "os N mais recentes" quando ha mais,
   * em vez de afirmar que o resto nao existe (CLAUDE.md, defeito 3).
   */
  orcamentosAbertos(ator: {
    companyId: string;
    userId: string;
  }): Promise<{ readonly itens: readonly ResumoDoOrcamento[]; readonly total: number }>;

  /** Um orcamento com os itens pelo CODIGO do produto; null se nao existe. */
  orcamento(
    ator: { companyId: string; userId: string },
    id: string,
  ): Promise<OrcamentoParaOBalcao | null>;

  /**
   * O orcamento virou venda no caixa: sai da lista de abertos, com o numero da
   * venda no motivo. A venda e um documento NOVO - o do balcao, com o preco de
   * agora -, e o orcamento fica como registro do que foi proposto.
   */
  encerrarOrcamento(
    ator: { companyId: string; userId: string },
    id: string,
    numeroDaVenda: string,
  ): Promise<void>;
}

export interface ResumoDoOrcamento {
  readonly id: string;
  readonly numero: string;
  readonly cliente: string;
  readonly total: string;
  readonly emitidoEm: Date;
}

export interface OrcamentoParaOBalcao {
  readonly id: string;
  readonly numero: string;
  readonly status: string;
  readonly customerId: string;
  readonly cliente: string;
  /** O desconto geral do documento, fora o dos itens. */
  readonly discount: string;
  readonly itens: readonly {
    /** SKU do produto; null se o produto saiu do cadastro. */
    readonly codigo: string | null;
    readonly description: string;
    readonly quantity: string;
    readonly discount: string;
  }[];
}

export interface ResumoDaVendaDoBalcao {
  readonly numero: string;
  readonly total: string;
  readonly cliente: string;
  readonly status: string;
}

/**
 * O que a venda de balcao deixa para o FINANCEIRO.
 *
 * A venda gera titulo a receber como qualquer venda - isso e regra de Vendas.
 * O que o PDV acrescenta e a BAIXA: no balcao o dinheiro entra na hora, e um
 * titulo em aberto para uma venda ja paga encheria o contas a receber de lixo
 * que ninguem consegue conciliar. Quem paga no ato nao deve nada.
 *
 * OPCIONAL de proposito: a instalacao sem Financeiro continua vendendo no
 * balcao, e a implementacao registrada nesse caso nao faz nada.
 */
export interface FinanceiroDoBalcao {
  /**
   * Baixa o titulo da venda pelo que foi pago em dinheiro e cartao.
   *
   * Devolve `false` quando nao ha nada a baixar - modulo inativo, instalacao
   * sem contas padrao, ou venda que nao gerou titulo. `false` NAO e erro: a
   * venda aconteceu e o dinheiro esta na gaveta, e recusa-la porque o
   * financeiro nao esta pronto seria o modulo errado dando a palavra final.
   */
  baixarVendaDoBalcao(
    ator: { companyId: string; userId: string },
    venda: {
      readonly saleId: string;
      readonly valorPago: string;
      readonly pagoEm: string;
    },
  ): Promise<boolean>;
}

/**
 * O que o PDV precisa do ESTOQUE.
 *
 * A mercadoria sai pelo modulo de Vendas, que ja confere o deposito no momento
 * da baixa. O que falta e antes: o terminal guarda de qual deposito o balcao
 * tira, e um id invalido gravado ali so apareceria na primeira venda do turno -
 * como violacao de chave estrangeira, com a fila esperando e a tela dizendo
 * "erro interno". Conferir na CONFIGURACAO transforma isso numa recusa que diz
 * o que consertar, no momento em que ha tempo de consertar.
 */
export interface EstoqueDoBalcao {
  depositoAtivo(companyId: string, warehouseId: string): Promise<boolean>;

  /**
   * Devolve ao deposito o que voltou numa troca, como ENTRADA com origem
   * `exchange` e a troca como referencia, em lote e numa transacao so.
   *
   * Sem custo unitario de proposito: a peca que volta nao tem custo novo, e
   * uma entrada sem custo deixa o custo medio como estava.
   */
  devolver(
    ator: { companyId: string; userId: string },
    devolucao: {
      readonly warehouseId: string;
      readonly exchangeId: string;
      readonly itens: readonly { readonly productId: string; readonly quantity: string }[];
    },
  ): Promise<void>;
}

export const CATALOGO_DO_BALCAO = Symbol("CATALOGO_DO_BALCAO");
export const ESTOQUE_DO_BALCAO = Symbol("ESTOQUE_DO_BALCAO");
export const VENDAS_DO_BALCAO = Symbol("VENDAS_DO_BALCAO");
export const FINANCEIRO_DO_BALCAO = Symbol("FINANCEIRO_DO_BALCAO");
