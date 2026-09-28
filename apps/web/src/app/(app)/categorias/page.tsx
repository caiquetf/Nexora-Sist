import type { Metadata } from "next";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../lib/listas";
import { ListasIncompletas } from "../../../shell/listas-incompletas";
import { criarCategoria, criarUnidade, moverCategoria, removerCategoria } from "../produtos/acoes";
import { mensagemDeRecusa } from "../produtos/recusa";
import type { CategoriaNaArvore, UnidadeResumo } from "../produtos/tipos";
import { ArvoreDeCategorias } from "./arvore";

export const metadata: Metadata = { title: "Categorias · NEXORA" };

/**
 * Categorias e unidades.
 *
 * Os dois cadastros de apoio do produto na mesma tela: sao a mesma conversa, e
 * nenhum dos dois tem volume que peca tela propria.
 */
export default async function CategoriasPage() {
  const [sessao, categorias, unidades] = await Promise.all([
    exigirSessao(),
    chamarApi<CategoriaNaArvore[]>("/registry/categories"),
    chamarApi<UnidadeResumo[]>("/registry/units"),
  ]);

  if (!categorias.ok) {
    return (
      <SemAcesso
        titulo="Categorias"
        mensagem={mensagemDeRecusa(
          categorias.error.code,
          categorias.error.message,
          "as categorias",
        )}
        traceId={categorias.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Categorias e unidades</h1>
        <p className="text-sm text-text-muted">
          A categoria organiza o catálogo; a unidade diz como o produto é medido. Filtrar por uma
          categoria traz também o que está nas subcategorias dela.
        </p>
      </header>

      <ListasIncompletas
        falhas={listasQueFalharam({
          "a lista de unidades": unidades,
        })}
      />

      <ArvoreDeCategorias
        categorias={categorias.data}
        unidades={unidades.ok ? unidades.data : []}
        podeGerenciar={pode(sessao, "registry.category.manage")}
        criar={criarCategoria}
        mover={moverCategoria}
        remover={removerCategoria}
        criarUnidade={criarUnidade}
      />
    </div>
  );
}
