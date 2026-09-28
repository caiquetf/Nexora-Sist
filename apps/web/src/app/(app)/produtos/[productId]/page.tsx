import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { atualizarProduto } from "../acoes";
import { FormularioDeProduto } from "../formulario";
import type { CategoriaNaArvore, ProdutoDetalhe, UnidadeResumo } from "../tipos";

export const metadata: Metadata = { title: "Produto · NEXORA" };

export default async function ProdutoPage({
  params,
}: {
  readonly params: Promise<{ productId: string }>;
}) {
  const { productId } = await params;
  const sessao = await exigirSessao();
  if (!pode(sessao, "registry.product.manage")) notFound();

  const [produto, categorias, unidades] = await Promise.all([
    chamarApi<ProdutoDetalhe>(`/registry/products/${productId}`),
    chamarApi<CategoriaNaArvore[]>("/registry/categories"),
    chamarApi<UnidadeResumo[]>("/registry/units"),
  ]);
  if (!produto.ok) notFound();

  // Sem as listas, a categoria apareceria em branco e as embalagens sem
  // unidade - e salvar tiraria a categoria e as embalagens do produto, sem
  // ninguem pedir. A edicao nao abre sem elas.
  if (!categorias.ok || !unidades.ok) {
    const erro = !unidades.ok ? unidades.error : !categorias.ok ? categorias.error : null;
    return (
      <SemAcesso
        titulo={produto.data.name}
        mensagem={`Não foi possível carregar as categorias e unidades, e sem elas salvar alteraria o produto: ${erro?.message ?? ""}`}
        traceId={erro?.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">{produto.data.name}</h1>
        <p className="font-mono text-sm text-text-muted">{produto.data.sku}</p>
      </header>
      <FormularioDeProduto
        produto={produto.data}
        categorias={categorias.data}
        unidades={unidades.data}
        acao={atualizarProduto}
      />
    </div>
  );
}
