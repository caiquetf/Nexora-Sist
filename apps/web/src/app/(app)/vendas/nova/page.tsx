import type { Metadata } from "next";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../../lib/listas";
import { ListasIncompletas } from "../../../../shell/listas-incompletas";
import { criarVenda } from "../acoes";
import { FormularioDeVenda } from "../formulario";
import { mensagemDeRecusa } from "../recusa";

export const metadata: Metadata = { title: "Novo orçamento · NEXORA" };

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

export default async function NovaVendaPage() {
  const [sessao, clientes, depositos, filiais] = await Promise.all([
    exigirSessao(),
    chamarApi<{ items: ParceiroResumo[] }>("/registry/partners?role=customer&pageSize=200"),
    chamarApi<DepositoResumo[]>("/inventory/warehouses"),
    chamarApi<BranchSummary[]>("/companies/current/branches"),
  ]);

  if (!pode(sessao, "sales.order.create")) {
    return (
      <SemAcesso
        titulo="Novo orçamento"
        mensagem={mensagemDeRecusa("PERMISSION_DENIED", "", "as vendas")}
      />
    );
  }

  // Sem filiais o formulario nao tem como ser enviado - o campo e
  // obrigatorio -, e a tela vazia nao diria por que.
  if (!filiais.ok) {
    return (
      <SemAcesso
        titulo="Novo orçamento"
        mensagem={`Não foi possível carregar a lista de filiais: ${filiais.error.message}`}
        traceId={filiais.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-2xl">Novo orçamento</h1>
        <p className="text-sm text-text-muted">
          O orçamento não promete nada: não reserva mercadoria nem baixa estoque. Confirmá-lo
          reserva; concluí-lo baixa.
        </p>
      </header>

      <ListasIncompletas
        falhas={listasQueFalharam({
          "a lista de clientes": clientes,
          "a lista de depósitos": depositos,
        })}
      />

      <FormularioDeVenda
        clientes={(clientes.ok ? clientes.data.items : []).map((c) => ({
          id: c.id,
          rotulo: c.tradeName ?? c.legalName,
        }))}
        depositos={(depositos.ok ? depositos.data : [])
          .filter((d) => d.isActive)
          .map((d) => ({ id: d.id, rotulo: `${d.code} — ${d.name}` }))}
        filiais={filiais.data.map((f) => ({
          id: f.id,
          rotulo: `${f.code} — ${f.name}`,
        }))}
        podeDarDesconto={pode(sessao, "sales.discount.grant")}
        acao={criarVenda}
      />
    </div>
  );
}
