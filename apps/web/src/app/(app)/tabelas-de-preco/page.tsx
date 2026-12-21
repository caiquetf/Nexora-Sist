import type { Metadata } from "next";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../produtos/recusa";
import { criarTabela } from "./acoes";
import { PainelDeTabelas } from "./painel";
import type { TabelaDePreco } from "./tipos";

export const metadata: Metadata = { title: "Tabelas de preço · NEXORA" };

/**
 * Tabelas de preco: paroquia, revenda.
 *
 * O cliente com tabela recebe o preco dela no orcamento, sem ninguem precisar
 * lembrar qual e o preco "de paroquia".
 */
export default async function TabelasDePrecoPage() {
  const [sessao, tabelas] = await Promise.all([
    exigirSessao(),
    chamarApi<TabelaDePreco[]>("/registry/price-tables"),
  ]);

  if (!tabelas.ok) {
    return (
      <SemAcesso
        titulo="Tabelas de preço"
        mensagem={mensagemDeRecusa(
          tabelas.error.code,
          tabelas.error.message,
          "as tabelas de preço",
        )}
        traceId={tabelas.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Tabelas de preço</h1>
        <p className="text-sm text-text-muted">
          Preço diferente para um grupo de clientes, como paróquias e revendas: um ajuste sobre o
          preço de venda e, quando precisar, preço fixo por produto. A tabela de cada cliente se
          escolhe no cadastro dele.
        </p>
      </header>
      <PainelDeTabelas
        tabelas={tabelas.data}
        podeGerenciar={pode(sessao, "registry.product.manage")}
        criar={criarTabela}
      />
    </div>
  );
}
