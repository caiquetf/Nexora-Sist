import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { Aviso } from "../../../../ui";
import { criarProduto } from "../acoes";
import { FormularioDeProduto } from "../formulario";
import type { CategoriaNaArvore, UnidadeResumo } from "../tipos";

export const metadata: Metadata = { title: "Novo produto · NEXORA" };

export default async function NovoProdutoPage() {
  const sessao = await exigirSessao();
  if (!pode(sessao, "registry.product.manage")) notFound();

  const [categorias, unidades] = await Promise.all([
    chamarApi<CategoriaNaArvore[]>("/registry/categories"),
    chamarApi<UnidadeResumo[]>("/registry/units"),
  ]);

  // Sem unidade nao ha produto: a unidade e obrigatoria, e um `<select>` vazio
  // deixaria a pessoa preencher a ficha inteira para receber a recusa no fim.
  if (unidades.ok && unidades.data.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl">Novo produto</h1>
        <Aviso
          estado={{
            ok: false,
            mensagem:
              "Cadastre ao menos uma unidade de medida antes: todo produto é vendido em alguma unidade.",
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
      <h1 className="text-2xl">Novo produto</h1>
      <FormularioDeProduto
        categorias={categorias.ok ? categorias.data : []}
        unidades={unidades.ok ? unidades.data : []}
        acao={criarProduto}
      />
    </div>
  );
}
