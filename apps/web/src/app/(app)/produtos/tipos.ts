/** O formato que a API de Cadastros devolve para produto, categoria e unidade. */
export interface ProdutoResumo {
  readonly id: string;
  readonly sku: string;
  readonly barcode: string | null;
  readonly name: string;
  readonly kind: string;
  readonly categoryId: string | null;
  readonly categoryName: string | null;
  readonly unitCode: string;
  readonly salePrice: string | null;
  readonly isActive: boolean;
  /** O produto principal, quando este e uma variacao dele. */
  readonly variantOf: string | null;
}

export interface ValorDeAtributo {
  readonly id: string;
  readonly value: string;
  readonly isActive: boolean;
  readonly productCount: number;
}

/** "Santo / devocao", "Material", "Tamanho" - com os valores dentro. */
export interface Atributo {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly isActive: boolean;
  readonly values: readonly ValorDeAtributo[];
}

export interface AtributoDoProduto {
  readonly attributeId: string;
  readonly attributeName: string;
  readonly valueId: string;
  readonly value: string;
}

export interface Variacao {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly salePrice: string | null;
  readonly isActive: boolean;
  readonly isMain: boolean;
}

export interface PacoteDeSegmento {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly categories: number;
  readonly attributes: readonly string[];
}

export interface UnidadeDoProduto {
  readonly unitId: string;
  readonly factor: string;
  readonly barcode: string | null;
}

export interface ProdutoDetalhe extends ProdutoResumo {
  readonly description: string | null;
  readonly unitId: string;
  readonly labelName: string | null;
  readonly labelModel?: "produto" | "roupa";
  readonly purchasePrice: string | null;
  readonly costExtraPercent: string | null;
  readonly costPrice: string | null;
  readonly maxDiscountPercent: string | null;
  readonly maxDiscountAmount: string | null;
  readonly netWeight: string | null;
  readonly grossWeight: string | null;
  readonly width: string | null;
  readonly height: string | null;
  readonly depthCm: string | null;
  readonly ncm: string | null;
  readonly cest: string | null;
  readonly taxOrigin: string | null;
  readonly units: readonly UnidadeDoProduto[];
  readonly attributes: readonly AtributoDoProduto[];
  /** A familia inteira, principal incluido; vazia sem variacao. */
  readonly variants: readonly Variacao[];
}

export interface PaginaDeProdutos {
  readonly items: readonly ProdutoResumo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface CategoriaNaArvore {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly path: string;
  readonly depth: number;
  readonly isActive: boolean;
  readonly productCount: number;
}

export interface UnidadeResumo {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly decimals: number;
  readonly isActive: boolean;
}

export const ROTULO_DE_TIPO: Record<string, string> = {
  product: "Produto",
  service: "Serviço",
};

/**
 * Origem da mercadoria, na tabela da Receita.
 *
 * Coletada na Fase 5 e usada na 11. Sao os valores que a nota exige - inventar
 * uma lista simplificada agora significaria recadastrar tudo depois.
 */
export const ORIGENS: readonly { valor: string; rotulo: string }[] = [
  { valor: "0", rotulo: "0 — Nacional" },
  { valor: "1", rotulo: "1 — Estrangeira, importação direta" },
  { valor: "2", rotulo: "2 — Estrangeira, adquirida no mercado interno" },
  { valor: "3", rotulo: "3 — Nacional, importação acima de 40%" },
  { valor: "4", rotulo: "4 — Nacional, processos produtivos básicos" },
  { valor: "5", rotulo: "5 — Nacional, importação até 40%" },
  { valor: "6", rotulo: "6 — Estrangeira, importação direta sem similar" },
  { valor: "7", rotulo: "7 — Estrangeira, mercado interno sem similar" },
  { valor: "8", rotulo: "8 — Nacional, importação acima de 70%" },
];

/**
 * O nome da categoria com o caminho ate ela.
 *
 * "Refrigerantes" sozinho e ambiguo quando existe em Bebidas e em Limpeza. O
 * caminho e o que torna a escolha inequivoca num `<select>`, onde nao ha arvore.
 */
export function caminhoDaCategoria(
  categoria: CategoriaNaArvore,
  todas: readonly CategoriaNaArvore[],
): string {
  const porId = new Map(todas.map((c) => [c.id, c]));
  const nomes: string[] = [];
  let atual: CategoriaNaArvore | undefined = categoria;
  // Limite igual ao do banco: a profundidade e travada em 10 niveis, e um laco
  // sem teto aqui viraria travamento se o dado chegasse inconsistente.
  for (let i = 0; atual && i < 10; i += 1) {
    nomes.unshift(atual.name);
    atual = atual.parentId ? porId.get(atual.parentId) : undefined;
  }
  return nomes.join(" › ");
}
