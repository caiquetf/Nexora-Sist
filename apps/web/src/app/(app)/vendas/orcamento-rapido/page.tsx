import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../recusa";
import { buscarClientes } from "../fidelidade/acoes";
import { consultarItem, criarOrcamentoRapido } from "./acoes";
import { OrcamentoRapido } from "./formulario";

export const metadata: Metadata = { title: "Orçamento rápido · NEXORA" };

/**
 * O orcamento de WhatsApp. O documento e o mesmo orcamento de Vendas - mesma
 * numeracao, mesma ficha -, so que montado com o minimo: quem, o que, quanto.
 */
export default async function OrcamentoRapidoPage() {
  const [sessao, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<CompanySummary>("/companies/current"),
  ]);
  if (!pode(sessao, "sales.order.create")) {
    return (
      <SemAcesso
        titulo="Orçamento rápido"
        mensagem={mensagemDeRecusa("PERMISSION_DENIED", "", "as vendas")}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Orçamento rápido</h1>
        <p className="text-sm text-text-muted">
          Para o cliente do WhatsApp: nome, telefone e os produtos. Ao gerar, abre a folha para
          imprimir ou salvar em PDF e enviar.
        </p>
      </header>
      <OrcamentoRapido
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        buscarClientes={buscarClientes}
        consultarItem={consultarItem}
        criar={criarOrcamentoRapido}
      />
    </div>
  );
}
