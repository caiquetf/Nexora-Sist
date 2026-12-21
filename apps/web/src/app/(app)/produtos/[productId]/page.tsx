import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { atualizarProduto } from "../acoes";
import { FormularioDeProduto } from "../formulario";
import type { Atributo, CategoriaNaArvore, ProdutoDetalhe, UnidadeResumo } from "../tipos";

export const metadata: Metadata = { title: "Produto · NEXORA" };

export default async function ProdutoPage({
  params,
}: {
  readonly params: Promise<{ productId: string }>;
}) {
  const { productId } = await params;
  const sessao = await exigirSessao();
  if (!pode(sessao, "registry.product.manage")) notFound();

  const [produto, categorias, unidades, atributos] = await Promise.all([
    chamarApi<ProdutoDetalhe>(`/registry/products/${productId}`),
    chamarApi<CategoriaNaArvore[]>("/registry/categories"),
    chamarApi<UnidadeResumo[]>("/registry/units"),
    chamarApi<Atributo[]>("/registry/attributes"),
  ]);
  if (!produto.ok) notFound();

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">{produto.data.name}</h1>
        <p className="font-mono text-sm text-text-muted">{produto.data.sku}</p>
      </header>
      {/* `key` pelo id: ir de uma variacao para a irma pelo link da familia
          reaproveitaria o formulario, e os campos nao controlados mostrariam
          os valores da anterior - salvar gravaria a irma com os dados dela. */}
      <FormularioDeProduto
        key={produto.data.id}
        produto={produto.data}
        atributos={atributos.ok ? atributos.data : []}
        categorias={categorias.ok ? categorias.data : []}
        unidades={unidades.ok ? unidades.data : []}
        acao={atualizarProduto}
      />
    </div>
  );
}
