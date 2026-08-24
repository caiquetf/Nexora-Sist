/**
 * O que Vendas precisa de OUTROS modulos - e nao vai buscar.
 *
 * Um modulo nunca importa outro (MODULE_SYSTEM.md 6, regra 1). Quem consome
 * declara a interface no proprio pacote; quem fornece a implementa; a aplicacao
 * liga as pontas. Assim Vendas compila, testa e roda com dublês no lugar de
 * Cadastros e Estoque - e o dia em que a mercadoria vier de um WMS externo,
 * troca-se o adaptador, e mais nada.
 */

export interface ProdutoParaVenda {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unitCode: string;
  /** Casas decimais da unidade: peca vendida em "UN" nao tem meia peca. */
  readonly casasDaUnidade: number;
  /** Preco de tabela. O documento congela o preco do MOMENTO; este e a sugestao. */
  readonly salePrice: string | null;
}

export interface CatalogoParaVenda {
  produto(companyId: string, productId: string): Promise<ProdutoParaVenda | null>;
  /** Em lote, para montar a lista de itens de um documento numa consulta so. */
  produtos(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoParaVenda>>;
  /** O cliente existe NESTA empresa, e e cliente - nao apenas fornecedor? */
  cliente(companyId: string, partnerId: string): Promise<{ id: string; name: string } | null>;
}

export interface BaixaDeEstoque {
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string;
}

export interface EstoqueParaVenda {
  /**
   * Baixa a mercadoria do deposito, em nome de um documento de venda.
   *
   * Em LOTE e numa transacao so: baixar item a item deixaria metade da venda
   * fora do estoque se a terceira linha falhasse por saldo insuficiente - e a
   * mercadoria sumiria do sistema no meio de uma entrega.
   */
  baixar(
    ator: { companyId: string; userId: string },
    referenciaId: string,
    itens: readonly BaixaDeEstoque[],
  ): Promise<void>;

  /** Devolve ao estoque o que a venda tinha baixado. */
  devolver(
    ator: { companyId: string; userId: string },
    referenciaId: string,
    itens: readonly BaixaDeEstoque[],
  ): Promise<void>;

  /** O deposito existe e esta ativo nesta empresa? */
  depositoAtivo(companyId: string, warehouseId: string): Promise<boolean>;
}

export const CATALOGO_PARA_VENDA = Symbol("CATALOGO_PARA_VENDA");
export const ESTOQUE_PARA_VENDA = Symbol("ESTOQUE_PARA_VENDA");
