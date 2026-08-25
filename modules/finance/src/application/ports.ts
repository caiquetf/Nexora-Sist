/**
 * O que o Financeiro precisa de OUTROS modulos - e nao vai buscar.
 *
 * Um modulo nunca importa outro (MODULE_SYSTEM.md 6), e a regra vale tambem no
 * nivel dos DADOS: ler a tabela de outro modulo por SQL nao importa o codigo
 * dele, mas acopla ao schema dele - que e pior, porque nada acusa quando aquele
 * schema mudar. O `doctor` precisava saber quais vendas foram concluidas, e a
 * primeira versao consultava `sales_orders` direto. Esta porta e o conserto.
 */

export interface DocumentoDeOrigem {
  readonly id: string;
  readonly numero: string;
  readonly total: string;
}

/**
 * Uma origem de titulo automatico, e como falar dela na tela.
 *
 * O Financeiro NAO lista as origens que existem - quem as declara e o adaptador
 * da aplicacao, que sabe quais modulos esta instalacao tem. Uma lista fixa aqui
 * ("sale", "purchase") faria o kernel financeiro precisar de uma linha nova a
 * cada modulo novo, e a linha esquecida seria invisivel: o `doctor` continuaria
 * verde enquanto a cobranca some.
 */
export interface OrigemDeDocumento {
  /** O valor gravado em `finance_documents.origin`. */
  readonly origem: string;
  /**
   * O `tipo` do achado no relatorio, em portugues como os demais.
   *
   * Declarado, e nao derivado da origem: derivar produziria `sale_sem_titulo`,
   * misturando ingles no meio de `baixa_divergente` e `lancamento_sem_linhas` -
   * e quebrando quem ja consome `venda_sem_titulo`.
   */
  readonly tipo: string;
  /** `sales_order`, `purchase_receipt`: o que a tela mostra como entidade. */
  readonly entidade: string;
  /** "A venda", "O recebimento" - o comeco da frase do achado. */
  readonly rotulo: string;
  /** O que fazer, quando o achado aparece. */
  readonly conserto: string;
}

export interface OrigensDeTitulo {
  /** As origens que esta instalacao sabe conferir. */
  origens(): readonly OrigemDeDocumento[];

  /**
   * Documentos concluidos que DEVERIAM ter gerado titulo, com os ids dados.
   *
   * Quem responde e o modulo dono do documento; o Financeiro so compara com o
   * que emitiu. A implementacao devolve lista vazia quando o modulo de origem
   * nao esta ativo - e isso e a resposta certa: sem Vendas, nao ha venda sem
   * titulo.
   */
  concluidosSemTitulo(
    companyId: string,
    origem: string,
    idsComTitulo: readonly string[],
  ): Promise<readonly DocumentoDeOrigem[]>;
}

export const ORIGENS_DE_TITULO = Symbol("ORIGENS_DE_TITULO");
