import Link from "next/link";
import type { Metadata } from "next";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../../lib/listas";
import { ListasIncompletas } from "../../../../shell/listas-incompletas";
import { criarDeposito } from "../acoes";
import { mensagemDeRecusa } from "../recusa";
import type { DepositoResumo } from "../tipos";
import { PainelDeDepositos } from "./painel";

export const metadata: Metadata = { title: "Depósitos · NEXORA" };

export default async function DepositosPage() {
  const [sessao, depositos, filiais] = await Promise.all([
    exigirSessao(),
    chamarApi<DepositoResumo[]>("/inventory/warehouses"),
    chamarApi<BranchSummary[]>("/companies/current/branches"),
  ]);

  if (!depositos.ok) {
    return (
      <SemAcesso
        titulo="Depósitos"
        mensagem={mensagemDeRecusa(depositos.error.code, depositos.error.message, "os depósitos")}
        traceId={depositos.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl">Depósitos</h1>
          <p className="text-sm text-text-muted">
            O depósito é por filial: a loja e o centro de distribuição têm contagens diferentes do
            mesmo produto, e somar as duas esconde o que faz alguém ir buscar no outro endereço.
          </p>
        </div>
        <Link href="/estoque" className="min-h-11 self-center text-sm hover:underline">
          Voltar ao estoque
        </Link>
      </header>

      <ListasIncompletas
        falhas={listasQueFalharam({
          "a lista de filiais": filiais,
        })}
      />

      <PainelDeDepositos
        depositos={depositos.data}
        filiais={filiais.ok ? filiais.data : []}
        podeGerenciar={pode(sessao, "inventory.warehouse.manage")}
        criar={criarDeposito}
      />
    </div>
  );
}
