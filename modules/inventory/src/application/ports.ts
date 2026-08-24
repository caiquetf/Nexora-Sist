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

export interface CatalogoDeProdutos {
  /** `null` quando o produto nao existe NESTA empresa, ou foi removido. */
  produto(companyId: string, productId: string): Promise<ProdutoDoCatalogo | null>;
}

/** Token de injecao. A aplicacao registra quem implementa. */
export const CATALOGO_DE_PRODUTOS = Symbol("CATALOGO_DE_PRODUTOS");
