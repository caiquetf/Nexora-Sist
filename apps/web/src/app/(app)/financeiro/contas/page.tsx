import type { Metadata } from "next";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../recusa";
import type { ContaContabil } from "../tipos";
import { PainelDeContas, type ContasPadrao } from "./painel";

export const metadata: Metadata = { title: "Plano de contas · NEXORA" };

export default async function ContasPage() {
  const [sessao, contas, padrao] = await Promise.all([
    exigirSessao(),
    chamarApi<ContaContabil[]>("/finance/accounts"),
    chamarApi<ContasPadrao>("/finance/preferences/accounts"),
  ]);

  if (!contas.ok) {
    return (
      <SemAcesso
        titulo="Plano de contas"
        mensagem={mensagemDeRecusa(contas.error.code, contas.error.message, "o plano de contas")}
        traceId={contas.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">Plano de contas</h1>
      <PainelDeContas
        contas={contas.data}
        padrao={
          padrao.ok
            ? padrao.data
            : { clientes: null, fornecedores: null, receitaDeVendas: null, caixa: null }
        }
        podeGerenciar={pode(sessao, "finance.account.manage")}
      />
    </div>
  );
}
