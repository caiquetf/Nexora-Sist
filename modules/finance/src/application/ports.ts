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

export interface OrigensDeTitulo {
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
    idsComTitulo: readonly string[],
  ): Promise<readonly DocumentoDeOrigem[]>;
}

export const ORIGENS_DE_TITULO = Symbol("ORIGENS_DE_TITULO");
