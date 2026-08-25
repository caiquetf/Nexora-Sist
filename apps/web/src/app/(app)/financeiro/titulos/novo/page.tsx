import type { Metadata } from "next";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../../recusa";
import type { ContaContabil } from "../../tipos";
import { FormularioDeTitulo } from "./formulario";

export const metadata: Metadata = { title: "Novo título · NEXORA" };

interface ParceiroResumo {
  readonly id: string;
  readonly legalName: string;
  readonly tradeName: string | null;
}

export default async function NovoTituloPage() {
  const [sessao, contas, parceiros, filiais, centros] = await Promise.all([
    exigirSessao(),
    chamarApi<ContaContabil[]>("/finance/accounts"),
    chamarApi<{ items: ParceiroResumo[] }>("/registry/partners?pageSize=200"),
    chamarApi<BranchSummary[]>("/companies/current/branches"),
    chamarApi<{ id: string; code: string; name: string }[]>("/finance/cost-centers"),
  ]);

  if (!pode(sessao, "finance.entry.post")) {
    return (
      <SemAcesso
        titulo="Novo título"
        mensagem={mensagemDeRecusa("PERMISSION_DENIED", "", "o financeiro")}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-2xl">Novo título</h1>
        <p className="text-sm text-text-muted">
          Emitir um título lança no razão na mesma hora: não existe título sem lançamento.
        </p>
      </header>

      <FormularioDeTitulo
        contas={contas.ok ? contas.data : []}
        parceiros={(parceiros.ok ? parceiros.data.items : []).map((p) => ({
          id: p.id,
          rotulo: p.tradeName ?? p.legalName,
        }))}
        filiais={(filiais.ok ? filiais.data : []).map((f) => ({
          id: f.id,
          rotulo: `${f.code} — ${f.name}`,
        }))}
        centros={(centros.ok ? centros.data : []).map((c) => ({
          id: c.id,
          rotulo: `${c.code} — ${c.name}`,
        }))}
      />
    </div>
  );
}
