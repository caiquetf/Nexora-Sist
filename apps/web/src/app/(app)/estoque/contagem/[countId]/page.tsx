import Link from "next/link";
import type { Metadata } from "next";
import { chamarApi } from "../../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../../../lib/listas";
import { ListasIncompletas } from "../../../../../shell/listas-incompletas";
import { anotarContagem, cancelarContagem, fecharContagem } from "../../acoes";
import { mensagemDeRecusa } from "../../recusa";
import type { ContagemDetalhe, DepositoResumo } from "../../tipos";
import { FolhaDeContagem } from "./folha";

export const metadata: Metadata = { title: "Contagem · NEXORA" };

interface ProdutoResumo {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
}

export default async function ContagemDetalhePage({
  params,
}: {
  readonly params: Promise<{ countId: string }>;
}) {
  const { countId } = await params;
  const [sessao, contagem, depositos, produtos] = await Promise.all([
    exigirSessao(),
    chamarApi<ContagemDetalhe>(`/inventory/counts/${countId}`),
    chamarApi<DepositoResumo[]>("/inventory/warehouses"),
    chamarApi<{ items: ProdutoResumo[] }>("/registry/products?pageSize=200"),
  ]);

  if (!contagem.ok) {
    return (
      <SemAcesso
        titulo="Contagem"
        mensagem={mensagemDeRecusa(contagem.error.code, contagem.error.message, "esta contagem")}
        traceId={contagem.error.traceId}
      />
    );
  }

  const deposito = (depositos.ok ? depositos.data : []).find(
    (d) => d.id === contagem.data.warehouseId,
  );

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl">
            Contagem — {deposito ? `${deposito.code} — ${deposito.name}` : "depósito"}
          </h1>
          <p className="text-sm text-text-muted">
            Iniciada em {new Date(contagem.data.startedAt).toLocaleString("pt-BR")}.
          </p>
        </div>
        <Link href="/estoque/contagem" className="min-h-11 self-center text-sm hover:underline">
          Voltar
        </Link>
      </header>

      <ListasIncompletas
        falhas={listasQueFalharam({
          "a lista de depósitos": depositos,
          "a lista de produtos": produtos,
        })}
      />

      <FolhaDeContagem
        contagem={contagem.data}
        produtos={produtos.ok ? produtos.data.items : []}
        podeContar={pode(sessao, "inventory.move.adjust")}
        anotar={anotarContagem}
        fechar={fecharContagem}
        cancelar={cancelarContagem}
      />
    </div>
  );
}
