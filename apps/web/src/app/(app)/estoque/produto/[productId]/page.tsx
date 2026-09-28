import Link from "next/link";
import type { Metadata } from "next";
import { chamarApi } from "../../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../../../lib/listas";
import { ListasIncompletas } from "../../../../../shell/listas-incompletas";
import { definirLimites } from "../../acoes";
import { mensagemDeRecusa } from "../../recusa";
import type { LinhaDoHistorico, PaginaDeSaldos } from "../../tipos";
import { Historico } from "./historico";

export const metadata: Metadata = { title: "Estoque do produto · NEXORA" };

export default async function EstoqueDoProdutoPage({
  params,
}: {
  readonly params: Promise<{ productId: string }>;
}) {
  const { productId } = await params;

  const [sessao, saldos, historico] = await Promise.all([
    exigirSessao(),
    chamarApi<PaginaDeSaldos>(`/inventory/balances?productId=${productId}`),
    chamarApi<LinhaDoHistorico[]>(`/inventory/products/${productId}/history`),
  ]);

  if (!saldos.ok) {
    return (
      <SemAcesso
        titulo="Estoque do produto"
        mensagem={mensagemDeRecusa(saldos.error.code, saldos.error.message, "o estoque")}
        traceId={saldos.error.traceId}
      />
    );
  }

  const nome = saldos.data.items[0]?.productName ?? "Produto";

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl">{nome}</h1>
          <p className="text-sm text-text-muted">
            Saldo por depósito e o histórico que explica cada mudança.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link
            href={`/produtos/${productId}`}
            className="min-h-11 self-center text-sm hover:underline"
          >
            Ficha do produto
          </Link>
          <Link href="/estoque" className="min-h-11 self-center text-sm hover:underline">
            Voltar ao estoque
          </Link>
        </div>
      </header>

      <ListasIncompletas
        falhas={listasQueFalharam({
          "o histórico de movimentos": historico,
        })}
      />

      <Historico
        productId={productId}
        saldos={saldos.data.items}
        movimentos={historico.ok ? historico.data : []}
        podeGerenciar={pode(sessao, "inventory.warehouse.manage")}
        definirLimites={definirLimites}
      />
    </div>
  );
}
