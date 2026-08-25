/**
 * O que o Estoque precisa saber do CATALOGO - e que o Estoque nao vai buscar.
 *
 * Um modulo nunca importa outro (MODULE_SYSTEM.md 6, regra 1). Quando ele
 * precisa de resposta sincrona, quem CONSOME declara a interface no proprio
 * pacote, e quem fornece a implementa; a aplicacao liga as duas pontas. Assim a
 * dependencia aponta para dentro de quem consome, e o Estoque continua
 * compilando, testando e rodando com um dublê no lugar do Cadastros.
 *
 * O que ele pergunta e o minimo: o produto existe nesta empresa, e quantas
 * casas decimais a unidade dele aceita. Nao pergunta preco, nome nem
 * categoria - pedir mais do que se usa transforma a porta num acoplamento
 * disfarcado.
 */
export interface ProdutoDoCatalogo {
  readonly id: string;
  /** Casas decimais da unidade base: peca em "UN" nao tem meia peca. */
  readonly casasDaUnidade: number;
}

/**
 * O minimo para EXIBIR uma linha de saldo.
 *
 * A tela de estoque mostra "Arroz 5kg", e nao um identificador. O saldo guarda
 * apenas o `product_id` - o nome mora no Cadastros -, entao ou o Estoque
 * importa o outro modulo (proibido, e com razao) ou pergunta pela porta. Pedir
 * so codigo, nome e unidade mantem a pergunta pequena: pedir o produto inteiro
 * transformaria a porta num acoplamento disfarcado.
 */
export interface ProdutoParaExibir {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unitCode: string;
}

export interface CatalogoDeProdutos {
  /** `null` quando o produto nao existe NESTA empresa, ou foi removido. */
  produto(companyId: string, productId: string): Promise<ProdutoDoCatalogo | null>;

  /**
   * O mesmo, para VARIOS produtos numa consulta so.
   *
   * Existe pelo lancamento em lote: conferir a unidade de cada linha com uma
   * pergunta propria seriam cinquenta idas ao banco num pedido de cinquenta
   * linhas, e todas elas antes de abrir a transacao que grava.
   */
  produtos(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoDoCatalogo>>;

  /**
   * Os dados de exibicao de VARIOS produtos, numa consulta so.
   *
   * Em lote de proposito: uma pergunta por linha de saldo seriam duzentas idas
   * ao banco numa tela de duzentas linhas, e a tela ficaria lenta por um
   * detalhe de composicao que ninguem ve.
   */
  paraExibir(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoParaExibir>>;
}

/** Token de injecao. A aplicacao registra quem implementa. */
export const CATALOGO_DE_PRODUTOS = Symbol("CATALOGO_DE_PRODUTOS");
