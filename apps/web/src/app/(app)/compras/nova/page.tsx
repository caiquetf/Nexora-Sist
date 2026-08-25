import type { Metadata } from "next";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { criarCompra } from "../acoes";
import { FormularioDeCompra } from "../formulario";
import { mensagemDeRecusa } from "../recusa";

export const metadata: Metadata = { title: "Nova cotação · NEXORA" };

interface ParceiroResumo {
  readonly id: string;
  readonly legalName: string;
  readonly tradeName: string | null;
}

interface DepositoResumo {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isActive: boolean;
}

export default async function NovaCompraPage() {
  const [sessao, fornecedores, depositos, filiais] = await Promise.all([
    exigirSessao(),
    chamarApi<{ items: ParceiroResumo[] }>("/registry/partners?role=supplier&pageSize=200"),
    chamarApi<DepositoResumo[]>("/inventory/warehouses"),
    chamarApi<BranchSummary[]>("/companies/current/branches"),
  ]);

  if (!pode(sessao, "purchases.order.create")) {
    return (
      <SemAcesso
        titulo="Nova cotação"
        mensagem={mensagemDeRecusa("PERMISSION_DENIED", "", "as compras")}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-2xl">Nova cotação</h1>
        <p className="text-sm text-text-muted">
          A cotação não compromete nada. Emitir o pedido assume o compromisso com o fornecedor; a
          mercadoria só entra no estoque quando cada remessa for registrada.
        </p>
      </header>

      <FormularioDeCompra
        fornecedores={(fornecedores.ok ? fornecedores.data.items : []).map((f) => ({
          id: f.id,
          rotulo: f.tradeName ?? f.legalName,
        }))}
        depositos={(depositos.ok ? depositos.data : [])
          .filter((d) => d.isActive)
          .map((d) => ({ id: d.id, rotulo: `${d.code} — ${d.name}` }))}
        filiais={(filiais.ok ? filiais.data : []).map((f) => ({
          id: f.id,
          rotulo: `${f.code} — ${f.name}`,
        }))}
        acao={criarCompra}
      />
    </div>
  );
}
