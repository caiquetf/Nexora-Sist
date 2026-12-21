/**
 * O que Vendas precisa de OUTROS modulos - e nao vai buscar.
 *
 * Um modulo nunca importa outro (MODULE_SYSTEM.md 6, regra 1). Quem consome
 * declara a interface no proprio pacote; quem fornece a implementa; a aplicacao
 * liga as pontas. Assim Vendas compila, testa e roda com dublês no lugar de
 * Cadastros e Estoque - e o dia em que a mercadoria vier de um WMS externo,
 * troca-se o adaptador, e mais nada.
 */

/** Teto de desconto do produto: percentual, ou reais por unidade. */
export type TetoDeDesconto =
  | { readonly tipo: "percent"; readonly valor: string }
  | { readonly tipo: "amount"; readonly valor: string };

export interface ProdutoParaVenda {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unitCode: string;
  /** Casas decimais da unidade: peca vendida em "UN" nao tem meia peca. */
  readonly casasDaUnidade: number;
  /**
   * O preco sugerido. Com cliente, ja e o preco DELE - a tabela de preco
   * (paroquia, revenda) resolvida por quem fornece o catalogo; sem cliente, o
   * preco de venda. O documento congela o preco do MOMENTO; este e a sugestao.
   */
  readonly salePrice: string | null;
  /** Quanto desconto este produto aguenta; null e sem teto proprio. */
  readonly teto: TetoDeDesconto | null;
}

export interface CatalogoParaVenda {
  produto(companyId: string, productId: string): Promise<ProdutoParaVenda | null>;
  /**
   * Em lote, para montar a lista de itens de um documento numa consulta so.
   * Com `customerId`, o preco vem pela tabela do cliente.
   */
  produtos(
    companyId: string,
    productIds: readonly string[],
    customerId?: string,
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

/**
 * O que a venda concluida deixa para o FINANCEIRO.
 *
 * A venda a prazo vira um titulo a receber. Quem decide isso e Vendas - "o que
 * acontece quando eu concluo uma venda" e regra deste modulo -, e por isso a
 * porta e declarada aqui. O Financeiro so a implementa.
 *
 * OPCIONAL de proposito: a instalacao que nao contratou o Financeiro continua
 * vendendo, e a implementacao registrada nesse caso nao faz nada. Uma
 * dependencia dura obrigaria quem so quer o balcao a ativar a contabilidade
 * inteira.
 */
export interface FinanceiroDaVenda {
  /**
   * Emite o titulo a receber da venda, se houver Financeiro ativo.
   *
   * Devolve o id do titulo, ou `null` quando nao ha nada para emitir - modulo
   * inativo, ou instalacao sem plano de contas configurado. `null` NAO e erro:
   * a venda ja aconteceu, e recusa-la porque o financeiro nao esta pronto
   * seria o modulo errado dando a palavra final.
   */
  emitirTituloDaVenda(
    ator: { companyId: string; userId: string },
    venda: {
      readonly orderId: string;
      readonly branchId: string;
      readonly customerId: string;
      readonly numero: string;
      readonly total: string;
      readonly emitidaEm: string;
      /**
       * O sinal que ja entrou, liquido, um valor por dia (AAAA-MM-DD). O titulo
       * nasce com essas partes baixadas, na data de cada uma - e na MESMA
       * transacao da emissao: titulo emitido sem a baixa do sinal cobraria do
       * cliente o que ele ja pagou, e a retomada nao saberia completar.
       */
      readonly sinais: readonly { readonly date: string; readonly amount: string }[];
    },
  ): Promise<string | null>;
}

export const CATALOGO_PARA_VENDA = Symbol("CATALOGO_PARA_VENDA");
export const FINANCEIRO_DA_VENDA = Symbol("FINANCEIRO_DA_VENDA");
export const ESTOQUE_PARA_VENDA = Symbol("ESTOQUE_PARA_VENDA");
