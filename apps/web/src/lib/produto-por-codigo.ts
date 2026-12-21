import { chamarApi } from "./acoes";

/**
 * O produto pelo codigo ou codigo de barras, com correspondencia EXATA.
 *
 * Era a mesma funcao escrita tres vezes - Vendas, Compras e Estoque - e a
 * quarta (tabelas de preco) seria a garantia de que uma delas divergiria.
 *
 * `code`, e nao `q`: a consulta por codigo casa EXATO no banco, sobre coluna
 * indexada. Com `q` a tela pedia os primeiros resultados de uma busca por
 * palavra e comparava aqui - e um codigo curto que fosse prefixo do NOME de
 * muitos produtos ficava de fora da janela, com a tela dizendo "nenhum produto
 * com o codigo" para um produto que existe (CLAUDE.md, defeito 3).
 *
 * Aproximacao NAO serve: vender, comprar ou precificar o produto errado e o
 * pior desfecho em qualquer das telas que usam isto.
 */
export async function acharProdutoPorCodigo(
  termo: string,
): Promise<
  { readonly ok: true; readonly id: string } | { readonly ok: false; readonly mensagem: string }
> {
  const limpo = termo.trim();
  if (!limpo) return { ok: false, mensagem: "Informe o código ou o código de barras." };

  const resposta = await chamarApi<{
    items: { id: string; sku: string; barcode: string | null }[];
  }>(`/registry/products?code=${encodeURIComponent(limpo)}&pageSize=5`);
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };

  const alvo = limpo.toUpperCase();
  const exatos = resposta.data.items.filter(
    (p) => p.sku.toUpperCase() === alvo || (p.barcode ?? "").toUpperCase() === alvo,
  );
  if (exatos.length === 1) return { ok: true, id: exatos[0]!.id };
  if (exatos.length > 1) {
    return { ok: false, mensagem: "Mais de um produto com este código. Use o código de barras." };
  }
  return { ok: false, mensagem: `Nenhum produto com o código "${limpo}".` };
}
