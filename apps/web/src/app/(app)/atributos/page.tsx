import type { Metadata } from "next";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { acrescentarValor, alterarValor, aplicarPacote, criarAtributo } from "../produtos/acoes";
import { mensagemDeRecusa } from "../produtos/recusa";
import type { Atributo, PacoteDeSegmento } from "../produtos/tipos";
import { PainelDeAtributos } from "./painel";

export const metadata: Metadata = { title: "Características · NEXORA" };

/**
 * Caracteristicas do produto: santo, material, tamanho.
 *
 * Cadastradas aqui e escolhidas na ficha do produto. O pacote do segmento
 * cria o ponto de partida; o resto e da loja.
 */
export default async function AtributosPage() {
  const [sessao, atributos, pacotes] = await Promise.all([
    exigirSessao(),
    chamarApi<Atributo[]>("/registry/attributes"),
    chamarApi<PacoteDeSegmento[]>("/registry/segment-packs"),
  ]);

  if (!atributos.ok) {
    return (
      <SemAcesso
        titulo="Características"
        mensagem={mensagemDeRecusa(
          atributos.error.code,
          atributos.error.message,
          "as características",
        )}
        traceId={atributos.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Características</h1>
        <p className="text-sm text-text-muted">
          O que descreve a peça além do nome: santo ou devoção, material, tamanho, acabamento. Na
          lista de produtos, dá para filtrar por qualquer uma delas.
        </p>
      </header>

      <PainelDeAtributos
        atributos={atributos.data}
        pacotes={pacotes.ok ? pacotes.data : []}
        podeGerenciar={pode(sessao, "registry.category.manage")}
        criar={criarAtributo}
        acrescentar={acrescentarValor}
        alterar={alterarValor}
        aplicar={aplicarPacote}
      />
    </div>
  );
}
