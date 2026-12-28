/**
 * O que Compras precisa de OUTROS modulos - e nao vai buscar.
 *
 * Um modulo nunca importa outro (MODULE_SYSTEM.md 6, regra 1). Quem consome
 * declara a interface no proprio pacote; quem fornece a implementa; a aplicacao
 * liga as pontas. Assim Compras compila, testa e roda com dublês no lugar de
 * Cadastros, Estoque e Financeiro - e o dia em que a mercadoria for conferida
 * por um WMS externo, troca-se o adaptador, e mais nada.
 */

export interface ProdutoParaCompra {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unitCode: string;
  /** Casas decimais da unidade: peca comprada em "UN" nao tem meia peca. */
  readonly casasDaUnidade: number;
  /**
   * O preco de compra do cadastro, ou o custo quando nao ha. O documento
   * congela o preco NEGOCIADO; este e a sugestao que a tela oferece, e nada
   * mais.
   */
  readonly costPrice: string | null;
}

export interface PrecoDaEntrada {
  readonly productId: string;
  readonly purchasePrice: string;
  readonly salePrice?: string | null;
}

export interface CatalogoParaCompra {
  produto(companyId: string, productId: string): Promise<ProdutoParaCompra | null>;
  /** Em lote, para montar a lista de itens de um documento numa consulta so. */
  produtos(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoParaCompra>>;
  /**
   * O parceiro existe NESTA empresa, e e fornecedor - nao apenas cliente?
   *
   * A distincao importa: comprar de um cadastro que existe so como cliente e
   * quase sempre o parceiro errado escolhido numa lista, e o erro so aparece na
   * conciliacao, quando um titulo a pagar esta no nome de quem devia dinheiro.
   */
  fornecedor(companyId: string, partnerId: string): Promise<{ id: string; name: string } | null>;

  /**
   * Os precos que a nota trouxe, gravados no cadastro do produto: o preco de
   * compra passa a ser o da nota (o custo segue pelo gatilho do Cadastro, com o
   * custo financeiro de cada produto) e, quando informado, o preco de venda.
   */
  atualizarPrecosDaEntrada(
    ator: { companyId: string; userId: string },
    itens: readonly PrecoDaEntrada[],
  ): Promise<void>;

  /**
   * O mesmo, para VARIOS fornecedores numa consulta so.
   *
   * Existe pela lista: perguntar um por vez abria uma transacao por fornecedor
   * distinto da pagina - ate duzentas em sequencia, cada uma pegando uma
   * conexao do pool. A versao em lote e a mesma correcao que o catalogo de
   * produtos ja tinha.
   *
   * Sem o filtro de papel, de proposito: aqui a pergunta e "como se chama quem
   * ja esta no documento", e um parceiro que deixou de ser fornecedor depois da
   * compra continua sendo o nome certo daquele pedido.
   */
  fornecedores(
    companyId: string,
    partnerIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
}

export interface EntradaDeEstoque {
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string;
  /**
   * O custo de AQUISICAO ja rateado. E ele que forma o custo medio.
   *
   * Nao e o preco do fornecedor: e o preco mais a parte que coube a esta linha
   * do frete, do seguro e da despesa, menos a do desconto. Ver `domain/custo.ts`.
   */
  readonly unitCost: string;
}

export interface EstoqueParaCompra {
  /**
   * Da entrada da mercadoria no deposito, em nome de um recebimento.
   *
   * Em LOTE e numa transacao so: lancar item a item deixaria metade da remessa
   * fora do estoque se a terceira linha falhasse - e a mercadoria estaria no
   * galpao sem estar no sistema, que e a divergencia que ninguem encontra.
   */
  entrar(
    ator: { companyId: string; userId: string },
    referenciaId: string,
    itens: readonly EntradaDeEstoque[],
  ): Promise<void>;

  /** O deposito existe e esta ativo nesta empresa? */
  depositoAtivo(companyId: string, warehouseId: string): Promise<boolean>;
}

/**
 * O que o recebimento deixa para o FINANCEIRO.
 *
 * O passivo nasce no RECEBIMENTO, e nao no pedido: um pedido de compra e uma
 * promessa, e promessa nao e divida. Quem deve ao fornecedor deve pelo que
 * recebeu - e por isso um recebimento parcial gera titulo parcial, que e o
 * comportamento certo e nao uma simplificacao.
 *
 * OPCIONAL de proposito: a instalacao que nao contratou o Financeiro continua
 * comprando e continua dando entrada no estoque, e a implementacao registrada
 * nesse caso nao faz nada. Uma dependencia dura obrigaria quem so quer
 * controlar compra e estoque a ativar a contabilidade inteira.
 */
export interface FinanceiroDaCompra {
  /**
   * Emite o titulo - ou os titulos - a pagar do recebimento.
   *
   * Devolve os ids emitidos, ou lista vazia quando nao ha nada para emitir:
   * modulo inativo, ou instalacao sem contas padrao configuradas. Lista vazia
   * NAO e erro: a mercadoria ja entrou no galpao, e recusar o fato consumado
   * porque o financeiro nao esta pronto seria o modulo errado dando a palavra
   * final.
   *
   * A condicao de pagamento vem do PEDIDO e produz uma parcela por prazo - e
   * por isso o retorno e uma lista, e nao um id.
   */
  emitirTitulosDaCompra(
    ator: { companyId: string; userId: string },
    recebimento: {
      readonly receiptId: string;
      readonly orderId: string;
      readonly branchId: string;
      readonly supplierId: string;
      readonly numero: string;
      readonly total: string;
      readonly recebidoEm: string;
      /** `"30/60/90"`. Vazio ou nulo significa a vista. */
      readonly paymentTerms: string | null;
    },
  ): Promise<readonly string[]>;
}

export const CATALOGO_PARA_COMPRA = Symbol("CATALOGO_PARA_COMPRA");
export const ESTOQUE_PARA_COMPRA = Symbol("ESTOQUE_PARA_COMPRA");
export const FINANCEIRO_DA_COMPRA = Symbol("FINANCEIRO_DA_COMPRA");
