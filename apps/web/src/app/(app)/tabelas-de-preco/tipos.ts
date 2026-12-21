export interface TabelaDePreco {
  readonly id: string;
  readonly name: string;
  readonly adjustmentPercent: string;
  readonly isActive: boolean;
  readonly notes: string | null;
  readonly itemCount: number;
  readonly customerCount: number;
}

export interface ItemDaTabela {
  readonly productId: string;
  readonly sku: string;
  readonly name: string;
  readonly salePrice: string | null;
  readonly price: string;
}

export interface TabelaDetalhada extends TabelaDePreco {
  readonly items: readonly ItemDaTabela[];
}

/**
 * "-10.0000" vira "10% abaixo do preço de venda".
 *
 * Por extenso, e nao "-10%": o sinal de menos some facil na leitura, e
 * "+10%" e "-10%" lidos trocados sao vinte pontos de margem.
 */
export function rotuloDoAjuste(percentual: string): string {
  const n = Number(percentual);
  if (!Number.isFinite(n) || n === 0) return "Preço de venda, sem ajuste";
  const valor = Math.abs(n).toLocaleString("pt-BR", { maximumFractionDigits: 4 });
  return n < 0 ? `${valor}% abaixo do preço de venda` : `${valor}% acima do preço de venda`;
}

/** O percentual para o campo do formulario: "-10.0000" vira "-10". */
export function percentualParaCampo(percentual: string): string {
  const n = Number(percentual);
  return Number.isFinite(n) ? String(n) : percentual;
}
