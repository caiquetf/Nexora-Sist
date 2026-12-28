import type { Metadata } from "next";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../recusa";
import { EntradaPorNota } from "./entrada";

export const metadata: Metadata = { title: "Entrada por nota · NEXORA" };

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
  readonly isDefault?: boolean;
}

/** Hoje no fuso da loja, em AAAA-MM-DD: a data da nota comeca nele. */
function hojeNaLoja(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

export default async function EntradaPorNotaPage() {
  const [sessao, fornecedores, depositos, filiais] = await Promise.all([
    exigirSessao(),
    chamarApi<{ items: ParceiroResumo[] }>("/registry/partners?role=supplier&pageSize=200"),
    chamarApi<DepositoResumo[]>("/inventory/warehouses"),
    chamarApi<BranchSummary[]>("/companies/current/branches"),
  ]);

  if (
    !pode(sessao, "purchases.receipt.create") ||
    !pode(sessao, "purchases.order.create") ||
    !pode(sessao, "purchases.order.approve")
  ) {
    return (
      <SemAcesso
        titulo="Entrada por nota"
        mensagem={mensagemDeRecusa("PERMISSION_DENIED", "", "as compras")}
      />
    );
  }

  const ativos = (depositos.ok ? depositos.data : []).filter((d) => d.isActive);
  // O deposito padrao primeiro: e para onde a nota vai quando ninguem escolhe.
  ativos.sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-2xl">Entrada por nota</h1>
        <p className="text-sm text-text-muted">
          Importe o XML da nota do fornecedor ou lance item por item. Ao confirmar, a mercadoria
          entra no estoque, o preço de compra de cada produto passa a ser o da nota e o preço de
          venda fica como você deixou.
        </p>
      </header>
      <EntradaPorNota
        fornecedores={(fornecedores.ok ? fornecedores.data.items : []).map((f) => ({
          id: f.id,
          rotulo: f.tradeName ?? f.legalName,
        }))}
        depositos={ativos.map((d) => ({ id: d.id, rotulo: `${d.code} — ${d.name}` }))}
        filiais={(filiais.ok ? filiais.data : []).map((f) => ({
          id: f.id,
          rotulo: `${f.code} — ${f.name}`,
        }))}
        hoje={hojeNaLoja()}
        podeMudarVenda={pode(sessao, "registry.product.manage")}
        podeEtiquetar={pode(sessao, "registry.product.manage")}
      />
    </div>
  );
}
