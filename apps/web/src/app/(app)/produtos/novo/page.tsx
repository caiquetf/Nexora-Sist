import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { Aviso } from "../../../../ui";
import { criarProduto } from "../acoes";
import { FormularioDeProduto } from "../formulario";
import type { Atributo, CategoriaNaArvore, ProdutoDetalhe, UnidadeResumo } from "../tipos";

export const metadata: Metadata = { title: "Novo produto · NEXORA" };

export default async function NovoProdutoPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sessao = await exigirSessao();
  if (!pode(sessao, "registry.product.manage")) notFound();

  // `?de=<id>`: nova variacao, com a ficha copiada daquele produto. Validado
  // como uuid antes de ir para a URL da API - e texto que veio do navegador.
  // `?copiar=<id>`: produto novo e independente, com a ficha inteira copiada -
  // so o codigo e o codigo de barras ficam em branco, para o sistema gerar os
  // proximos (o banco recusa codigo repetido de qualquer jeito).
  const params = await searchParams;
  const uuid = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  const modeloId = uuid(params.de);
  const copiaId = modeloId ? null : uuid(params.copiar);

  const [categorias, unidades, atributos, modelo] = await Promise.all([
    chamarApi<CategoriaNaArvore[]>("/registry/categories"),
    chamarApi<UnidadeResumo[]>("/registry/units"),
    chamarApi<Atributo[]>("/registry/attributes"),
    modeloId || copiaId
      ? chamarApi<ProdutoDetalhe>(`/registry/products/${modeloId ?? copiaId}`)
      : null,
  ]);

  // Sem unidade nao ha produto: a unidade e obrigatoria, e um `<select>` vazio
  // deixaria a pessoa preencher a ficha inteira para receber a recusa no fim.
  // Toda empresa nasce com as unidades comuns (registry:0009); isto so
  // aparece se a loja desativou todas.
  if (unidades.ok && !unidades.data.some((u) => u.isActive)) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl">Novo produto</h1>
        <Aviso
          estado={{
            ok: false,
            mensagem:
              "Nenhuma unidade de medida ativa. Ative ou cadastre uma: todo produto é vendido em alguma unidade.",
          }}
        />
        <a href="/categorias" className="text-primary underline">
          Ir para categorias e unidades
        </a>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">
        {modelo?.ok ? (copiaId ? `Cópia de ${modelo.data.name}` : "Nova variação") : "Novo produto"}
      </h1>
      <FormularioDeProduto
        {...(modelo?.ok ? (copiaId ? { copia: modelo.data } : { modelo: modelo.data }) : {})}
        atributos={atributos.ok ? atributos.data : []}
        categorias={categorias.ok ? categorias.data : []}
        unidades={unidades.ok ? unidades.data : []}
        acao={criarProduto}
      />
    </div>
  );
}
